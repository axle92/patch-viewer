# Patch Viewer

A lightweight, fast patch/diff file viewer for Windows, built with Tauri + HTML/CSS/JS.

## Features

- **Side-by-side diff view** - View old and new content side by side with syntax highlighting
- **Multi-tab support** - Open multiple patch files in different tabs within the same window
- **File tree navigation** - Hierarchical file tree with expand/collapse directories
- **Search with filters**
  - Case sensitive search (Aa)
  - Whole word match (ab)
  - Search scope: new file (right) / old file (left)
  - Match count per file
  - Navigate between matches (F3 / Shift+F3)
- **File association** - Double-click `.patch` or `.diff` files to open
- **Single instance** - Multiple files open in tabs instead of new windows
- **Drag & drop** - Drag files into the window to open
- **Resizable panels** - Adjustable file tree width

## Screenshot

![Patch Viewer Screenshot](screenshot.png)

## Installation

### Download

Download the latest MSI installer from [Releases](https://github.com/yourname/patch-viewer/releases).

### Build from source

Prerequisites:
- [Rust](https://rustup.rs/) (latest stable)
- [Node.js](https://nodejs.org/) (for Tauri CLI, optional)

```bash
# Clone the repository
git clone https://github.com/yourname/patch-viewer.git
cd patch-viewer

# Build release
cd src-tauri
cargo build --release

# The executable will be at: src-tauri/target/release/patch-viewer.exe
```

To build MSI installer:
```bash
cargo install tauri-cli
cargo tauri build
```

## Usage

### Open files
- Click "Open File" button
- Drag & drop `.patch` or `.diff` files
- Double-click files in Explorer (after MSI installation)
- Command line: `patch-viewer.exe file.patch`

### Search
- Type in search box to filter and highlight matches
- `Aa` - Toggle case sensitive
- `ab` - Toggle whole word match
- `New/Old` - Switch search scope between new file (right column) or old file (left column)
- `F3` - Next match
- `Shift+F3` - Previous match

### Tabs
- Open multiple files to show tab bar
- Click tab to switch
- Right-click tab for context menu (Close, Close Others, Close All)

## Tech Stack

- **Backend**: Rust + Tauri 2.x
- **Frontend**: Vanilla HTML/CSS/JavaScript (no framework)
- **Plugins**: tauri-plugin-dialog, tauri-plugin-fs, tauri-plugin-single-instance

## License

MIT License
