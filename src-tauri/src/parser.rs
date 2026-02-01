use serde::Serialize;

/// Diff 统计信息
#[derive(Debug, Clone, Default, Serialize)]
pub struct DiffStats {
    pub additions: usize,
    pub deletions: usize,
}

/// 行类型
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LineKind {
    Context,
    Add,
    Delete,
}

/// Diff 行
#[derive(Debug, Clone, Serialize)]
pub struct DiffLine {
    pub kind: LineKind,
    pub content: String,
    pub old_line_num: Option<u32>,
    pub new_line_num: Option<u32>,
}

/// Hunk (变更块)
#[derive(Debug, Clone, Serialize)]
pub struct Hunk {
    pub old_start: u32,
    pub old_count: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub lines: Vec<DiffLine>,
}

/// 单个文件的 diff
#[derive(Debug, Clone, Serialize)]
pub struct FileDiff {
    pub old_path: String,
    pub new_path: String,
    pub hunks: Vec<Hunk>,
    pub stats: DiffStats,
    pub is_binary: bool,
    pub is_new_file: bool,
    pub is_deleted: bool,
}

/// 整个 patch 文件
#[derive(Debug, Clone, Default, Serialize)]
pub struct PatchFile {
    pub files: Vec<FileDiff>,
}

/// 解析 unified diff 格式的 patch 文件
pub fn parse_patch(content: &str) -> Result<PatchFile, String> {
    let mut patch = PatchFile::default();
    let lines: Vec<&str> = content.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        if lines[i].starts_with("diff ") {
            let (file_diff, next_i) = parse_file_diff(&lines, i)?;
            patch.files.push(file_diff);
            i = next_i;
        } else if lines[i].starts_with("--- ") && lines[i].len() > 4 {
            let next_line = lines.get(i + 1).unwrap_or(&"");
            if next_line.starts_with("+++ ") {
                let (file_diff, next_i) = parse_file_diff(&lines, i)?;
                patch.files.push(file_diff);
                i = next_i;
            } else {
                i += 1;
            }
        } else {
            i += 1;
        }
    }

    Ok(patch)
}

fn parse_file_diff(lines: &[&str], start: usize) -> Result<(FileDiff, usize), String> {
    let mut i = start;
    let mut old_path = String::new();
    let mut new_path = String::new();
    let mut is_binary = false;
    let mut is_new_file = false;
    let mut is_deleted = false;

    if lines[i].starts_with("diff ") {
        if let Some(paths) = parse_git_diff_header(lines[i]) {
            old_path = paths.0;
            new_path = paths.1;
        }
        i += 1;
    }

    while i < lines.len() {
        let line = lines[i];
        if line.starts_with("new file mode") {
            is_new_file = true;
            i += 1;
        } else if line.starts_with("deleted file mode") {
            is_deleted = true;
            i += 1;
        } else if line.starts_with("index ") || line.starts_with("old mode") || line.starts_with("new mode") {
            i += 1;
        } else if line.starts_with("Binary files") {
            is_binary = true;
            i += 1;
            break;
        } else if line.starts_with("---") {
            break;
        } else if line.starts_with("diff ") {
            break;
        } else if line == "-- " || line == "--" {
            break;
        } else if line.starts_with("From ") && line.contains(" Mon ") {
            break;
        } else {
            i += 1;
        }
    }

    if i < lines.len() && lines[i].starts_with("---") {
        let path = parse_file_path(lines[i], "---");
        if old_path.is_empty() {
            old_path = path;
        }
        i += 1;
    }

    if i < lines.len() && lines[i].starts_with("+++") {
        let path = parse_file_path(lines[i], "+++");
        if new_path.is_empty() {
            new_path = path;
        }
        i += 1;
    }

    if old_path.is_empty() {
        old_path = "(unknown)".to_string();
    }
    if new_path.is_empty() {
        new_path = old_path.clone();
    }

    let mut hunks = Vec::new();
    let mut stats = DiffStats::default();

    while i < lines.len() {
        if lines[i].starts_with("@@") {
            let (hunk, next_i, hunk_stats) = parse_hunk(lines, i)?;
            hunks.push(hunk);
            stats.additions += hunk_stats.additions;
            stats.deletions += hunk_stats.deletions;
            i = next_i;
        } else if lines[i].starts_with("diff ") {
            break;
        } else if lines[i] == "-- " || lines[i] == "--" {
            break;
        } else if lines[i].starts_with("From ") && lines[i].contains(" Mon ") {
            break;
        } else {
            i += 1;
        }
    }

    Ok((
        FileDiff {
            old_path,
            new_path,
            hunks,
            stats,
            is_binary,
            is_new_file,
            is_deleted,
        },
        i,
    ))
}

fn parse_git_diff_header(line: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() >= 4 && parts[0] == "diff" && parts[1] == "--git" {
        let old = parts[2].strip_prefix("a/").unwrap_or(parts[2]);
        let new = parts[3].strip_prefix("b/").unwrap_or(parts[3]);
        return Some((old.to_string(), new.to_string()));
    }
    None
}

fn parse_file_path(line: &str, prefix: &str) -> String {
    let rest = line.strip_prefix(prefix).unwrap_or(line).trim();
    let path = rest.strip_prefix("a/")
        .or_else(|| rest.strip_prefix("b/"))
        .unwrap_or(rest);
    
    if let Some(tab_pos) = path.find('\t') {
        path[..tab_pos].to_string()
    } else {
        path.to_string()
    }
}

fn parse_hunk(lines: &[&str], start: usize) -> Result<(Hunk, usize, DiffStats), String> {
    let header = lines[start];
    let (old_start, old_count, new_start, new_count) = parse_hunk_header(header)?;

    let mut hunk_lines = Vec::new();
    let mut stats = DiffStats::default();
    let mut i = start + 1;
    let mut old_line = old_start;
    let mut new_line = new_start;

    while i < lines.len() {
        let line = lines[i];
        
        if line.starts_with("@@") || line.starts_with("diff ") {
            break;
        }

        if line == "-- " || line == "--" {
            break;
        }

        if line.starts_with("From ") && line.contains(" Mon ") {
            break;
        }

        let (kind, content) = if let Some(rest) = line.strip_prefix('+') {
            (LineKind::Add, rest.to_string())
        } else if let Some(rest) = line.strip_prefix('-') {
            (LineKind::Delete, rest.to_string())
        } else if let Some(rest) = line.strip_prefix(' ') {
            (LineKind::Context, rest.to_string())
        } else if line.is_empty() {
            (LineKind::Context, String::new())
        } else if line.starts_with('\\') {
            i += 1;
            continue;
        } else {
            (LineKind::Context, line.to_string())
        };

        let (old_num, new_num) = match kind {
            LineKind::Context => {
                let nums = (Some(old_line), Some(new_line));
                old_line += 1;
                new_line += 1;
                nums
            }
            LineKind::Add => {
                stats.additions += 1;
                let nums = (None, Some(new_line));
                new_line += 1;
                nums
            }
            LineKind::Delete => {
                stats.deletions += 1;
                let nums = (Some(old_line), None);
                old_line += 1;
                nums
            }
        };

        hunk_lines.push(DiffLine {
            kind,
            content,
            old_line_num: old_num,
            new_line_num: new_num,
        });

        i += 1;
    }

    Ok((
        Hunk {
            old_start,
            old_count,
            new_start,
            new_count,
            lines: hunk_lines,
        },
        i,
        stats,
    ))
}

fn parse_hunk_header(header: &str) -> Result<(u32, u32, u32, u32), String> {
    let header = header.trim_start_matches('@').trim();
    let parts: Vec<&str> = header.split("@@").next().unwrap_or("").split_whitespace().collect();

    if parts.len() < 2 {
        return Err("Invalid hunk header".to_string());
    }

    let (old_start, old_count) = parse_range(parts[0].trim_start_matches('-'))?;
    let (new_start, new_count) = parse_range(parts[1].trim_start_matches('+'))?;

    Ok((old_start, old_count, new_start, new_count))
}

fn parse_range(s: &str) -> Result<(u32, u32), String> {
    let parts: Vec<&str> = s.split(',').collect();
    let start: u32 = parts[0].parse().map_err(|_| "Invalid line number")?;
    let count: u32 = if parts.len() > 1 {
        parts[1].parse().map_err(|_| "Invalid count")?
    } else {
        1
    };
    Ok((start, count))
}
