#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod parser;

use parser::{parse_patch, PatchFile};
use std::fs;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

// 存储待打开的文件路径
static PENDING_FILES: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[tauri::command]
fn open_patch_file(path: String) -> Result<PatchFile, String> {
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("无法读取文件: {}", e))?;
    parse_patch(&content)
}

#[tauri::command]
fn get_pending_files() -> Vec<String> {
    let mut files = PENDING_FILES.lock().unwrap();
    let result = files.clone();
    files.clear();
    result
}

fn emit_open_files(app: &AppHandle, files: Vec<String>) {
    if !files.is_empty() {
        let _ = app.emit("open-files", files);
    }
}

fn main() {
    // 收集命令行参数中的文件路径
    let args: Vec<String> = std::env::args().skip(1).collect();
    let initial_files: Vec<String> = args
        .into_iter()
        .filter(|arg| {
            let lower = arg.to_lowercase();
            lower.ends_with(".patch") || lower.ends_with(".diff")
        })
        .collect();

    // 存储初始文件
    if !initial_files.is_empty() {
        let mut files = PENDING_FILES.lock().unwrap();
        files.extend(initial_files);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // 当有新实例尝试启动时，收集文件参数并发送给主窗口
            let files: Vec<String> = argv
                .into_iter()
                .skip(1)
                .filter(|arg| {
                    let lower = arg.to_lowercase();
                    lower.ends_with(".patch") || lower.ends_with(".diff")
                })
                .collect();

            if !files.is_empty() {
                // 聚焦主窗口
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_focus();
                }
                // 发送打开文件事件
                emit_open_files(app, files);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![open_patch_file, get_pending_files])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
