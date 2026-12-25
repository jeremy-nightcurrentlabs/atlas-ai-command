@echo off
rem Atlas on a Windows computer without its window: the core alone, used from a browser on another computer through SSH.
rem It listens on this computer only. ATLAS_PORT chooses another port (default 4777). Ctrl+C stops it.
setlocal
if not defined ATLAS_PORT set "ATLAS_PORT=4777"
set "ATLAS_GREETING=1"
set "ELECTRON_RUN_AS_NODE=1"
set "NODE_NO_WARNINGS=1"
set "HERE=%~dp0"
set "PATH=%HERE:~0,-1%;%PATH%"
set "ATLAS_APP_COMMAND=["%HERE:\=\\%Atlas AI Command.exe"]"
"%HERE%Atlas AI Command.exe" "%HERE%resources\app\src\core\main.ts" %*
