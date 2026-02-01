// Tauri API - 等待Tauri加载完成
let invoke, open, listen;

async function initTauri() {
    while (!window.__TAURI__) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    
    invoke = window.__TAURI__.core.invoke;
    listen = window.__TAURI__.event.listen;
    
    if (window.__TAURI__.dialog) {
        open = window.__TAURI__.dialog.open;
    } else {
        open = async (options) => {
            return await invoke('plugin:dialog|open', options);
        };
    }
    
    console.log('Tauri API initialized');
}

// 状态
let currentPatch = null;
let selectedFileIndex = null;
let searchQuery = '';
let currentMatchIndex = 0;
let totalMatches = 0;
let matchElements = [];
let fileMatchCounts = new Map(); // 文件索引 -> 匹配数

// 搜索选项状态
let caseSensitive = false;  // 区分大小写
let wholeWord = false;      // 全词匹配
let searchScope = 'new';    // 搜索范围: 'new'(新文件/右列), 'old'(旧文件/左列), 'all'(全部)

// 多标签状态
let tabs = [];           // { id, name, path, patch, selectedFileIndex, searchQuery, currentMatchIndex }
let activeTabId = null;
let tabIdCounter = 0;

// DOM 元素
let openBtn, searchInput, fileTree, diffView, currentFileEl, statsInfo, statusText;
let matchInfo, prevMatchBtn, nextMatchBtn;
let fileTreePanel, splitter, tabBar;
let caseSensitiveBtn, wholeWordBtn, scopeNewBtn, scopeOldBtn;

// 初始化
document.addEventListener('DOMContentLoaded', async () => {
    openBtn = document.getElementById('openBtn');
    searchInput = document.getElementById('searchInput');
    fileTree = document.getElementById('fileTree');
    diffView = document.getElementById('diffView');
    currentFileEl = document.getElementById('currentFile');
    statsInfo = document.getElementById('statsInfo');
    statusText = document.getElementById('statusText');
    matchInfo = document.getElementById('matchInfo');
    prevMatchBtn = document.getElementById('prevMatchBtn');
    nextMatchBtn = document.getElementById('nextMatchBtn');
    fileTreePanel = document.getElementById('fileTreePanel');
    splitter = document.getElementById('splitter');
    tabBar = document.getElementById('tabBar');
    caseSensitiveBtn = document.getElementById('caseSensitiveBtn');
    wholeWordBtn = document.getElementById('wholeWordBtn');
    scopeNewBtn = document.getElementById('scopeNewBtn');
    scopeOldBtn = document.getElementById('scopeOldBtn');
    
    await initTauri();
    
    openBtn.addEventListener('click', openFile);
    searchInput.addEventListener('input', onSearchChange);
    prevMatchBtn.addEventListener('click', goToPrevMatch);
    nextMatchBtn.addEventListener('click', goToNextMatch);
    
    // 搜索选项按钮事件
    caseSensitiveBtn.addEventListener('click', toggleCaseSensitive);
    wholeWordBtn.addEventListener('click', toggleWholeWord);
    scopeNewBtn.addEventListener('click', () => setSearchScope('new'));
    scopeOldBtn.addEventListener('click', () => setSearchScope('old'));
    
    // 键盘快捷键
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F3') {
            e.preventDefault();
            if (e.shiftKey) {
                goToPrevMatch();
            } else {
                goToNextMatch();
            }
        }
    });

    setupDragDrop();
    setupSplitter();
    updateMatchButtons();
    updateScopeButtonsVisibility();
    
    // 监听从其他实例传来的文件打开事件
    listen('open-files', async (event) => {
        const files = event.payload;
        for (const path of files) {
            await loadPatchFile(path);
        }
    });
    
    // 加载命令行传入的初始文件
    loadPendingFiles();
});

// 加载待处理的文件（命令行参数）
async function loadPendingFiles() {
    try {
        const files = await invoke('get_pending_files');
        for (const path of files) {
            await loadPatchFile(path);
        }
    } catch (err) {
        console.error('Failed to load pending files:', err);
    }
}

// 搜索变更处理
function onSearchChange(e) {
    searchQuery = e.target.value;
    currentMatchIndex = 0;
    
    // 更新当前标签的搜索状态
    const currentTab = tabs.find(t => t.id === activeTabId);
    if (currentTab) {
        currentTab.searchQuery = searchQuery;
        currentTab.currentMatchIndex = 0;
    }
    
    // 控制搜索范围按钮显示
    updateScopeButtonsVisibility();
    
    refreshSearch();
}

// 更新搜索范围按钮显示状态
function updateScopeButtonsVisibility() {
    const scopeGroup = document.querySelector('.search-scope-group');
    if (scopeGroup) {
        scopeGroup.style.display = searchQuery ? 'flex' : 'none';
    }
    // 上一个/下一个匹配按钮也根据搜索词显示
    prevMatchBtn.style.display = searchQuery ? '' : 'none';
    nextMatchBtn.style.display = searchQuery ? '' : 'none';
}

// 刷新搜索结果
function refreshSearch() {
    // 计算每个文件的匹配数
    calculateFileMatchCounts();
    
    // 重新渲染文件树（带过滤）
    renderFileTree();
    
    // 重新渲染当前diff
    if (selectedFileIndex !== null && currentPatch) {
        renderDiff(currentPatch.files[selectedFileIndex]);
    }
}

// 切换大小写敏感
function toggleCaseSensitive() {
    caseSensitive = !caseSensitive;
    caseSensitiveBtn.classList.toggle('active', caseSensitive);
    currentMatchIndex = 0;
    refreshSearch();
}

// 切换全词匹配
function toggleWholeWord() {
    wholeWord = !wholeWord;
    wholeWordBtn.classList.toggle('active', wholeWord);
    currentMatchIndex = 0;
    refreshSearch();
}

// 设置搜索范围
function setSearchScope(scope) {
    searchScope = scope;
    scopeNewBtn.classList.toggle('active', scope === 'new');
    scopeOldBtn.classList.toggle('active', scope === 'old');
    currentMatchIndex = 0;
    refreshSearch();
}

// 构建搜索正则表达式
function buildSearchRegex(query, flags = 'g') {
    let pattern = escapeRegex(query);
    if (wholeWord) {
        pattern = `\\b${pattern}\\b`;
    }
    const regexFlags = caseSensitive ? flags : flags + 'i';
    return new RegExp(pattern, regexFlags);
}

// 计算每个文件的匹配数
function calculateFileMatchCounts() {
    fileMatchCounts.clear();
    
    if (!currentPatch || !searchQuery) return;
    
    const regex = buildSearchRegex(searchQuery, 'g');
    
    currentPatch.files.forEach((file, index) => {
        let count = 0;
        if (file.hunks) {
            for (const hunk of file.hunks) {
                for (const line of hunk.lines) {
                    // 根据搜索范围决定统计哪些行
                    let shouldCount = false;
                    if (searchScope === 'new') {
                        // 新文件(右列)：add 和 context
                        shouldCount = line.kind !== 'delete';
                    } else if (searchScope === 'old') {
                        // 旧文件(左列)：delete 和 context
                        shouldCount = line.kind !== 'add';
                    } else {
                        // 全部：所有行
                        shouldCount = true;
                    }
                    
                    if (shouldCount) {
                        const matches = (line.content.match(regex) || []).length;
                        count += matches;
                    }
                }
            }
        }
        if (count > 0) {
            fileMatchCounts.set(index, count);
        }
    });
}

// 设置拖放
function setupDragDrop() {
    listen('tauri://file-drop', async (event) => {
        const paths = event.payload.paths;
        if (paths && paths.length > 0) {
            // 支持同时拖入多个文件
            for (const path of paths) {
                await loadPatchFile(path);
            }
        }
    });
}

// 设置分隔条拖动
function setupSplitter() {
    let isDragging = false;
    let startX = 0;
    let startWidth = 0;
    
    splitter.addEventListener('mousedown', (e) => {
        isDragging = true;
        startX = e.clientX;
        startWidth = fileTreePanel.offsetWidth;
        splitter.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        e.preventDefault();
    });
    
    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        
        const delta = e.clientX - startX;
        const newWidth = Math.max(150, Math.min(600, startWidth + delta));
        fileTreePanel.style.width = newWidth + 'px';
    });
    
    document.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            splitter.classList.remove('dragging');
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        }
    });
}

// 打开文件
async function openFile() {
    try {
        statusText.textContent = '正在打开文件对话框...';
        
        const selected = await open({
            title: '选择 Patch/Diff 文件',
            filters: [{
                name: 'Patch/Diff files',
                extensions: ['patch', 'diff']
            }, {
                name: 'All files',
                extensions: ['*']
            }],
            multiple: true
        });
        
        if (selected) {
            // 支持多选，selected可能是数组或单个路径
            const paths = Array.isArray(selected) ? selected : [selected];
            for (const path of paths) {
                await loadPatchFile(path);
            }
        } else {
            statusText.textContent = '已取消';
        }
    } catch (err) {
        showError('打开文件失败: ' + err);
    }
}

// 加载 patch 文件
async function loadPatchFile(path) {
    try {
        // 检查是否已打开
        const existingTab = tabs.find(t => t.path === path);
        if (existingTab) {
            switchTab(existingTab.id);
            statusText.textContent = `已切换到: ${existingTab.name}`;
            return;
        }
        
        statusText.textContent = '正在加载...';
        const patch = await invoke('open_patch_file', { path });
        
        // 创建新标签
        const tabId = tabIdCounter++;
        const fileName = path.split(/[/\\]/).pop();
        const newTab = {
            id: tabId,
            name: fileName,
            path: path,
            patch: patch,
            selectedFileIndex: null,
            searchQuery: '',
            currentMatchIndex: 0
        };
        
        tabs.push(newTab);
        activeTabId = tabId;
        
        // 更新当前状态
        currentPatch = patch;
        selectedFileIndex = null;
        searchQuery = '';
        searchInput.value = '';
        currentMatchIndex = 0;
        fileMatchCounts.clear();
        
        renderTabBar();
        renderFileTree();
        updateStats();
        
        diffView.innerHTML = '<div class="diff-placeholder">选择左侧文件查看差异</div>';
        currentFileEl.textContent = '选择左侧文件查看差异';
        statusText.textContent = `已加载: ${fileName}`;
        updateMatchInfo();
    } catch (err) {
        showError('加载失败: ' + err);
    }
}

// 渲染文件树
function renderFileTree() {
    if (!currentPatch || !currentPatch.files) {
        fileTree.innerHTML = '<div class="file-item">无文件</div>';
        return;
    }

    const tree = buildTree(currentPatch.files);
    fileTree.innerHTML = renderTreeNode(tree, '');
    
    fileTree.querySelectorAll('.file-item').forEach(el => {
        el.addEventListener('click', () => {
            const index = parseInt(el.dataset.index);
            selectFile(index);
        });
    });

    fileTree.querySelectorAll('.dir-item').forEach(el => {
        el.addEventListener('click', () => {
            const children = el.nextElementSibling;
            if (children) {
                children.classList.toggle('collapsed');
                const arrow = el.querySelector('.dir-arrow');
                arrow.textContent = children.classList.contains('collapsed') ? '▶' : '▼';
            }
        });
    });
}

// 构建树结构
function buildTree(files) {
    const root = {};
    
    files.forEach((file, index) => {
        // 如果有搜索词，只显示有匹配的文件
        if (searchQuery && !fileMatchCounts.has(index)) {
            return;
        }
        
        const path = file.new_path !== '/dev/null' ? file.new_path : file.old_path;
        const parts = path.split('/');
        
        let current = root;
        for (let i = 0; i < parts.length - 1; i++) {
            const part = parts[i];
            if (!current[part]) {
                current[part] = { __isDir: true, __children: {} };
            }
            current = current[part].__children;
        }
        
        const fileName = parts[parts.length - 1];
        const newTotal = (file.stats.additions || 0) + (file.stats.deletions || 0);
        const matchCount = fileMatchCounts.get(index) || 0;
        
        if (current[fileName] && current[fileName].__isFile) {
            const existingTotal = (current[fileName].__stats.additions || 0) + (current[fileName].__stats.deletions || 0);
            if (newTotal > existingTotal) {
                current[fileName] = { __isFile: true, __index: index, __stats: file.stats, __matchCount: matchCount };
            }
        } else {
            current[fileName] = { __isFile: true, __index: index, __stats: file.stats, __matchCount: matchCount };
        }
    });
    
    // 清理空目录
    cleanEmptyDirs(root);
    
    return root;
}

// 清理空目录
function cleanEmptyDirs(node) {
    for (const [key, value] of Object.entries(node)) {
        if (value.__isDir) {
            cleanEmptyDirs(value.__children);
            if (Object.keys(value.__children).length === 0) {
                delete node[key];
            }
        }
    }
}

// 渲染树节点
function renderTreeNode(node, prefix) {
    let html = '';
    const entries = Object.entries(node).sort((a, b) => {
        const aIsDir = a[1].__isDir;
        const bIsDir = b[1].__isDir;
        if (aIsDir && !bIsDir) return -1;
        if (!aIsDir && bIsDir) return 1;
        return a[0].localeCompare(b[0]);
    });

    for (const [name, value] of entries) {
        if (value.__isDir) {
            const fullPath = prefix + name;
            html += `
                <div class="dir-item" title="${escapeHtml(fullPath)}">
                    <span class="dir-arrow">▼</span>
                    <span class="file-icon">📁</span>
                    <span class="file-name">${escapeHtml(name)}</span>
                </div>
                <div class="dir-children">
                    ${renderTreeNode(value.__children, prefix + name + '/')}
                </div>
            `;
        } else if (value.__isFile) {
            const icon = getFileIcon(name);
            const stats = value.__stats;
            const matchCount = value.__matchCount || 0;
            const fullPath = prefix + name;
            html += `
                <div class="file-item" data-index="${value.__index}" title="${escapeHtml(fullPath)}">
                    <span class="file-icon">${icon}</span>
                    <span class="file-name">${escapeHtml(name)}</span>
                    ${matchCount > 0 ? `<span class="file-match-count">(${matchCount})</span>` : ''}
                    <span class="file-stats">
                        ${stats.additions > 0 ? `<span class="add">+${stats.additions}</span>` : ''}
                        ${stats.deletions > 0 ? `<span class="del">-${stats.deletions}</span>` : ''}
                    </span>
                </div>
            `;
        }
    }
    
    return html;
}

// 获取文件图标
function getFileIcon(name) {
    const ext = name.split('.').pop().toLowerCase();
    const icons = {
        'rs': '🦀', 'py': '🐍', 'js': '📜', 'ts': '📘',
        'c': '📄', 'cpp': '📄', 'h': '📋', 'hpp': '📋',
        'java': '☕', 'go': '🐹', 'rb': '💎', 'md': '📝',
        'json': '📋', 'yaml': '📄', 'yml': '📄', 'toml': '📄',
        'html': '🌐', 'css': '🎨', 'sql': '📊', 'sh': '📜'
    };
    return icons[ext] || '📄';
}

// 选择文件
function selectFile(index) {
    selectedFileIndex = index;
    currentMatchIndex = 0;
    
    // 更新当前标签状态
    const currentTab = tabs.find(t => t.id === activeTabId);
    if (currentTab) {
        currentTab.selectedFileIndex = index;
    }
    
    fileTree.querySelectorAll('.file-item').forEach(el => {
        el.classList.remove('selected');
        if (parseInt(el.dataset.index) === index) {
            el.classList.add('selected');
        }
    });

    const file = currentPatch.files[index];
    currentFileEl.textContent = file.new_path;
    renderDiff(file);
}

// 渲染 Diff
function renderDiff(file) {
    if (file.is_binary) {
        diffView.innerHTML = '<div class="diff-placeholder">(二进制文件)</div>';
        updateMatchInfo();
        return;
    }

    if (!file.hunks || file.hunks.length === 0) {
        diffView.innerHTML = '<div class="diff-placeholder">(无变更)</div>';
        updateMatchInfo();
        return;
    }

    let html = '';
    for (const hunk of file.hunks) {
        html += renderHunk(hunk);
    }
    
    diffView.innerHTML = html;
    
    // 收集匹配元素
    collectMatchElements();
    updateMatchInfo();
    highlightCurrentMatch();
}

// 收集匹配元素
function collectMatchElements() {
    // 根据搜索范围收集匹配元素
    let selector;
    if (searchScope === 'new') {
        selector = '.diff-column-right .search-highlight';
    } else if (searchScope === 'old') {
        selector = '.diff-column-left .search-highlight';
    } else {
        selector = '.search-highlight';
    }
    
    matchElements = Array.from(diffView.querySelectorAll(selector));
    totalMatches = matchElements.length;
    
    if (currentMatchIndex >= totalMatches) {
        currentMatchIndex = 0;
    }
}

// 更新匹配信息
function updateMatchInfo() {
    if (!searchQuery || totalMatches === 0) {
        matchInfo.textContent = '';
    } else {
        matchInfo.textContent = `${currentMatchIndex + 1}/${totalMatches}`;
    }
    updateMatchButtons();
}

// 更新导航按钮状态
function updateMatchButtons() {
    const hasMatches = searchQuery && totalMatches > 0;
    prevMatchBtn.disabled = !hasMatches;
    nextMatchBtn.disabled = !hasMatches;
}

// 高亮当前匹配
function highlightCurrentMatch() {
    // 移除所有current类
    matchElements.forEach(el => el.classList.remove('current'));
    
    // 高亮当前匹配
    if (matchElements.length > 0 && currentMatchIndex < matchElements.length) {
        const current = matchElements[currentMatchIndex];
        current.classList.add('current');
        current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

// 上一个匹配
function goToPrevMatch() {
    if (totalMatches === 0) return;
    
    currentMatchIndex = (currentMatchIndex - 1 + totalMatches) % totalMatches;
    updateMatchInfo();
    highlightCurrentMatch();
}

// 下一个匹配
function goToNextMatch() {
    if (totalMatches === 0) return;
    
    currentMatchIndex = (currentMatchIndex + 1) % totalMatches;
    updateMatchInfo();
    highlightCurrentMatch();
}

// 渲染 Hunk
function renderHunk(hunk) {
    const { leftLines, rightLines } = buildSideBySideLines(hunk.lines);
    
    return `
        <div class="hunk">
            <div class="hunk-header">@@ -${hunk.old_start},${hunk.old_count} +${hunk.new_start},${hunk.new_count} @@</div>
            <div class="diff-columns">
                <div class="diff-column diff-column-left">
                    <div class="diff-column-header">旧文件</div>
                    ${renderColumn(leftLines)}
                </div>
                <div class="diff-column diff-column-right">
                    <div class="diff-column-header">新文件</div>
                    ${renderColumn(rightLines)}
                </div>
            </div>
        </div>
    `;
}

// 构建 side-by-side 行
function buildSideBySideLines(lines) {
    const leftLines = [];
    const rightLines = [];
    
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        
        if (line.kind === 'context') {
            leftLines.push({ ...line });
            rightLines.push({ ...line });
            i++;
        } else if (line.kind === 'delete') {
            const deletes = [];
            while (i < lines.length && lines[i].kind === 'delete') {
                deletes.push(lines[i]);
                i++;
            }
            
            const adds = [];
            while (i < lines.length && lines[i].kind === 'add') {
                adds.push(lines[i]);
                i++;
            }
            
            const maxLen = Math.max(deletes.length, adds.length);
            for (let j = 0; j < maxLen; j++) {
                if (j < deletes.length) {
                    leftLines.push(deletes[j]);
                } else {
                    leftLines.push({ kind: 'empty', content: '', old_line_num: null, new_line_num: null });
                }
                
                if (j < adds.length) {
                    rightLines.push(adds[j]);
                } else {
                    rightLines.push({ kind: 'empty', content: '', old_line_num: null, new_line_num: null });
                }
            }
        } else if (line.kind === 'add') {
            leftLines.push({ kind: 'empty', content: '', old_line_num: null, new_line_num: null });
            rightLines.push(line);
            i++;
        } else {
            i++;
        }
    }
    
    return { leftLines, rightLines };
}

// 渲染列
function renderColumn(lines) {
    return lines.map(line => {
        const lineNum = line.old_line_num || line.new_line_num || '';
        const content = highlightSearch(escapeHtml(line.content));
        const kindClass = line.kind === 'add' ? 'add' : 
                         line.kind === 'delete' ? 'delete' : 
                         line.kind === 'empty' ? 'empty' : 'context';
        
        return `
            <div class="diff-line ${kindClass}">
                <div class="line-num">${lineNum}</div>
                <div class="line-content">${content || ' '}</div>
            </div>
        `;
    }).join('');
}

// 搜索高亮
function highlightSearch(text) {
    if (!searchQuery) return text;
    
    const regex = buildSearchRegex(searchQuery, 'g');
    return text.replace(regex, '<span class="search-highlight">$&</span>');
}

// 更新统计
function updateStats() {
    if (!currentPatch) {
        statsInfo.textContent = '';
        return;
    }
    
    let totalAdd = 0, totalDel = 0;
    for (const file of currentPatch.files) {
        totalAdd += file.stats.additions;
        totalDel += file.stats.deletions;
    }
    
    statsInfo.innerHTML = `
        ${currentPatch.files.length} 个文件 
        <span style="color: #4caf50">+${totalAdd}</span> 
        <span style="color: #f44336">-${totalDel}</span>
    `;
}

// 显示错误
function showError(msg) {
    statusText.textContent = msg;
    console.error(msg);
}

// 工具函数
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 渲染标签栏
function renderTabBar() {
    // 只有多个标签时显示
    if (tabs.length <= 1) {
        tabBar.style.display = 'none';
        return;
    }
    
    tabBar.style.display = 'flex';
    tabBar.innerHTML = tabs.map(tab => {
        const isActive = tab.id === activeTabId;
        return `
            <div class="tab-item ${isActive ? 'active' : ''}" data-tab-id="${tab.id}" title="${escapeHtml(tab.path)}">
                <span class="tab-name">${escapeHtml(tab.name)}</span>
                <button class="tab-close" data-tab-id="${tab.id}" title="关闭">&times;</button>
            </div>
        `;
    }).join('');
    
    // 绑定点击事件
    tabBar.querySelectorAll('.tab-item').forEach(el => {
        el.addEventListener('click', (e) => {
            if (e.target.classList.contains('tab-close')) return;
            const tabId = parseInt(el.dataset.tabId);
            switchTab(tabId);
        });
        
        // 右键菜单
        el.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const tabId = parseInt(el.dataset.tabId);
            showTabContextMenu(e.clientX, e.clientY, tabId);
        });
    });
    
    // 关闭按钮
    tabBar.querySelectorAll('.tab-close').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tabId = parseInt(btn.dataset.tabId);
            closeTab(tabId);
        });
    });
}

// 切换标签
function switchTab(tabId) {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) return;
    
    // 保存当前标签状态
    const currentTab = tabs.find(t => t.id === activeTabId);
    if (currentTab) {
        currentTab.selectedFileIndex = selectedFileIndex;
        currentTab.searchQuery = searchQuery;
        currentTab.currentMatchIndex = currentMatchIndex;
    }
    
    // 切换到新标签
    activeTabId = tabId;
    currentPatch = tab.patch;
    selectedFileIndex = tab.selectedFileIndex;
    searchQuery = tab.searchQuery;
    currentMatchIndex = tab.currentMatchIndex;
    
    // 更新UI
    searchInput.value = searchQuery;
    calculateFileMatchCounts();
    renderTabBar();
    renderFileTree();
    updateStats();
    
    if (selectedFileIndex !== null && currentPatch.files[selectedFileIndex]) {
        currentFileEl.textContent = currentPatch.files[selectedFileIndex].new_path;
        renderDiff(currentPatch.files[selectedFileIndex]);
    } else {
        diffView.innerHTML = '<div class="diff-placeholder">选择左侧文件查看差异</div>';
        currentFileEl.textContent = '选择左侧文件查看差异';
        updateMatchInfo();
    }
    
    statusText.textContent = `当前: ${tab.name}`;
}

// 关闭标签
function closeTab(tabId) {
    const index = tabs.findIndex(t => t.id === tabId);
    if (index === -1) return;
    
    tabs.splice(index, 1);
    
    if (tabs.length === 0) {
        // 没有标签了
        activeTabId = null;
        currentPatch = null;
        selectedFileIndex = null;
        searchQuery = '';
        searchInput.value = '';
        fileMatchCounts.clear();
        
        renderTabBar();
        fileTree.innerHTML = '<div class="file-item">无文件</div>';
        diffView.innerHTML = '<div class="diff-placeholder">拖放 .patch 或 .diff 文件到此处打开</div>';
        currentFileEl.textContent = '选择左侧文件查看差异';
        statsInfo.textContent = '';
        statusText.textContent = '就绪';
        updateMatchInfo();
    } else if (tabId === activeTabId) {
        // 关闭的是当前标签，切换到相邻标签
        const newIndex = Math.min(index, tabs.length - 1);
        switchTab(tabs[newIndex].id);
    } else {
        // 关闭的不是当前标签，只更新标签栏
        renderTabBar();
    }
}

// 关闭其他标签
function closeOtherTabs(tabId) {
    tabs = tabs.filter(t => t.id === tabId);
    activeTabId = tabId;
    const tab = tabs[0];
    currentPatch = tab.patch;
    selectedFileIndex = tab.selectedFileIndex;
    searchQuery = tab.searchQuery;
    currentMatchIndex = tab.currentMatchIndex;
    
    searchInput.value = searchQuery;
    calculateFileMatchCounts();
    renderTabBar();
    renderFileTree();
    updateStats();
    
    if (selectedFileIndex !== null && currentPatch.files[selectedFileIndex]) {
        currentFileEl.textContent = currentPatch.files[selectedFileIndex].new_path;
        renderDiff(currentPatch.files[selectedFileIndex]);
    } else {
        diffView.innerHTML = '<div class="diff-placeholder">选择左侧文件查看差异</div>';
        currentFileEl.textContent = '选择左侧文件查看差异';
        updateMatchInfo();
    }
}

// 关闭所有标签
function closeAllTabs() {
    tabs = [];
    activeTabId = null;
    currentPatch = null;
    selectedFileIndex = null;
    searchQuery = '';
    searchInput.value = '';
    fileMatchCounts.clear();
    
    renderTabBar();
    fileTree.innerHTML = '<div class="file-item">无文件</div>';
    diffView.innerHTML = '<div class="diff-placeholder">拖放 .patch 或 .diff 文件到此处打开</div>';
    currentFileEl.textContent = '选择左侧文件查看差异';
    statsInfo.textContent = '';
    statusText.textContent = '就绪';
    updateMatchInfo();
}

// 显示标签右键菜单
let contextMenu = null;
function showTabContextMenu(x, y, tabId) {
    // 移除已有菜单
    if (contextMenu) {
        contextMenu.remove();
    }
    
    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu';
    contextMenu.innerHTML = `
        <div class="context-menu-item" data-action="close">关闭</div>
        <div class="context-menu-item" data-action="close-others">关闭其他</div>
        <div class="context-menu-item" data-action="close-all">关闭所有</div>
    `;
    
    contextMenu.style.cssText = `
        position: fixed;
        left: ${x}px;
        top: ${y}px;
        background: #fff;
        border: 1px solid #ddd;
        border-radius: 4px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.15);
        z-index: 1000;
        padding: 4px 0;
    `;
    
    document.body.appendChild(contextMenu);
    
    contextMenu.querySelectorAll('.context-menu-item').forEach(item => {
        item.style.cssText = 'padding: 8px 16px; cursor: pointer;';
        item.addEventListener('mouseenter', () => item.style.background = '#f0f0f0');
        item.addEventListener('mouseleave', () => item.style.background = '#fff');
        item.addEventListener('click', () => {
            const action = item.dataset.action;
            if (action === 'close') {
                closeTab(tabId);
            } else if (action === 'close-others') {
                closeOtherTabs(tabId);
            } else if (action === 'close-all') {
                closeAllTabs();
            }
            contextMenu.remove();
            contextMenu = null;
        });
    });
    
    // 点击其他地方关闭菜单
    setTimeout(() => {
        document.addEventListener('click', function closeMenu() {
            if (contextMenu) {
                contextMenu.remove();
                contextMenu = null;
            }
            document.removeEventListener('click', closeMenu);
        });
    }, 0);
}
