# Lumen — System Care

A polished, local-first Windows desktop app for **seeing what your PC is doing** and **freeing up disk space**. Double-click `Lumen.exe`: it starts a tiny server bound to `127.0.0.1`, opens your default browser, and shows a live dashboard. Everything — UI, charts, hardware specs, cleaner — runs on your computer; nothing is uploaded and there are no CDN or internet dependencies.

```
dist\Lumen.exe        ← ready-to-run build (Windows 10/11, 64-bit)
```

## Quick start

1. Run `dist\Lumen.exe`.
2. Your default browser opens `http://127.0.0.1:4173/` (the first free port from 4173–4195 is used).
3. Use **Quit** at the bottom of the sidebar when you are done. Closing the browser tab alone does not stop the service.

Launching the exe again while Lumen is already running just re-opens the existing dashboard.

### Command line

```
Lumen.exe [--port <port>] [--no-open]

  --port <port>   Use a specific localhost port (default: first free port from 4173)
  --port=<port>   Same as above
  --no-open       Start the server without opening the browser
  -h, --help      Show help (pipe or redirect to see it from a console)
  -V, --version   Show version
```

The release exe is a GUI-subsystem binary (no console window), so `--help` and `--version` are best viewed with `Lumen.exe --help | more` or similar.

## What is inside

| Page | What it does |
| --- | --- |
| **Overview** | Greeting, dynamic health headline, uptime, four live stat cards (CPU, memory, storage, network) with sparklines, a tabbed 90-second system-load chart (CPU / Memory / Network) with hover tooltips, per-core bars, memory donut, battery ring, drive meters and the busiest processes. |
| **Performance** | Wider telemetry view: 90-second charts for CPU, memory, network (download/upload) and disk (read/write), per-core grid, commit charge, interface counts and per-drive storage meters. |
| **Storage cleaner** | **Files by type**: pick a suggested folder or browse to any folder, scan it, and see files grouped by extension (`.mkv`, `.mp4`, `.zip`, …) with counts, sizes, share bars and sortable-by-size file lists. Tick files or whole groups and move them to the **Recycle Bin** — recoverable. **Junk sweeper**: scan well-known junk locations (user temp, Windows temp, browser caches, crash dumps), review each category, permanently delete only what you select, and empty the Recycle Bin. |
| **Processes** | Live process list with search, sortable columns (name, PID, CPU, memory), CPU/memory meters and *End task*. Critical Windows processes and Lumen itself are protected. |
| **PC specs** | Read-only hardware inventory: OS, CPU, RAM modules, GPU/display, physical disks and volumes, motherboard/BIOS, network adapters, monitors, audio devices and battery. Copy the report to the clipboard or download it as JSON; refresh on demand. |
| **Look & feel** | Dark and light glassmorphic themes (remembered between visits), animated charts drawn on canvas, custom inline SVG icon set, responsive layout with icon rail and off-canvas drawer, toasts, confirmation modals, reduced-motion support. |

All charts, fonts and icons are local: no CDN, no web fonts, no analytics.

## Safety and privacy

- **Loopback only.** The server binds to `127.0.0.1` and rejects requests whose `Host` header is not `127.0.0.1` or `localhost`.
- **Per-launch session token.** Every API call except `/api/health` requires an `X-Lumen-Token` header whose random value is embedded in the served page. Without it the API returns `401`.
- **No cross-origin access.** `OPTIONS` preflights are rejected, POSTs must be `application/json`, and responses carry `X-Frame-Options: DENY`, `nosniff`, `Cross-Origin-Resource-Policy: same-origin` and a strict CSP.
- **Deletion is allowlisted.** The cleaner can only recycle paths that were part of the most recent scan, and the junk sweeper can only delete paths that were part of the most recent junk scan. Files created after a scan, or paths outside it, are refused. The latest target list is replaced by every new scan, and a scan only keeps one target at a time.
- **Two levels of removal.** Files-by-type uses the Windows Recycle Bin (`SHFileOperationW`), so removals are recoverable. The junk sweeper permanently deletes temp/cache/crash-dump items after an explicit warning — files in use are skipped.
- **Protected processes.** Low-PID system processes and a denylist of critical Windows and Lumen processes cannot be ended from the UI or API.
- **Bounded scans.** A file scan keeps at most 40,000 files and a junk scan at most 30,000 items; hidden, system, reparse-point/cloud-only items and protected system folders (`Windows`, `Program Files`, `ProgramData`, `$RECYCLE.BIN`, `System Volume Information`, `AppData` when scanning a drive root, etc.) are skipped automatically.
- Request bodies are capped at 16 MB. Everything runs in memory and nothing is written to disk except the files you explicitly recycle or delete.

## Build from source

Requirements: Windows 10/11, a recent Rust toolchain (`cargo`), and Windows PowerShell 5.1 (used read-only for the hardware inventory). No Node.js is needed to run; `node --check` is optional for syntax-checking the frontend.

```powershell
cd lumen
cargo build --release
# binary: target\release\Lumen.exe  (copy it to dist\Lumen.exe if you like)
```

Release profile: size-optimised, thin LTO, stripped, panic = abort, `windows_subsystem = "windows"`.

### Project layout

```
lumen/
  Cargo.toml
  README.md
  dist/Lumen.exe           prebuilt release binary
  src/
    main.rs                HTTP server, routing, security checks, bootstrap
    metrics.rs             background sysinfo sampler (CPU, RAM, disks, network, battery, processes)
    cleaner.rs             file/junk scans, allowlists, recycle/delete flows, folder picker
    specs.rs + specs.ps1   read-only CIM hardware inventory (PowerShell, encoded command, cached)
    win.rs                 Windows FFI helpers (Recycle Bin, battery, process kill, token, browser, PowerShell)
    web/
      index.html           app shell + inline SVG icon sprite
      app.css              glassmorphic dark/light design system and responsive layout
      app.js               single-page app (hash routing, charts, cleaner, processes, specs)
```

`src\web\app.css`, `app.js` and `index.html` are embedded into the exe at compile time.

## Notes and limits

- Built for Windows 10/11 x64. Process control uses Windows APIs; other platforms are not supported.
- The hardware inventory is collected in the background at startup and can take a few seconds (and a few more on **Refresh**); the Specs page shows a skeleton until it is ready.
- A junk scan runs synchronously and may take several seconds when browser caches are large; the live UI pauses briefly while it finishes.
- Live GPU load is not sampled; GPU model, VRAM and driver details are reported on the **PC specs** page.
- `--port <n>` lets you run an instance on a different port alongside a default one; a plain double-click launch reuses any Lumen already answering on the default port range.
- `Lumen.exe` is not code-signed, so Windows SmartScreen may ask for confirmation the first time you run it on another PC.

Version 1.0.0
