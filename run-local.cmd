@echo off
setlocal
cd /d "%~dp0"
if not exist backend\.env (
  echo Copy backend\.env.example to backend\.env and configure local PostgreSQL and keys first.
  exit /b 1
)
if not exist backend\node_modules call npm.cmd --prefix backend ci
if errorlevel 1 exit /b 1
if not exist frontend\node_modules call npm.cmd --prefix frontend ci
if errorlevel 1 exit /b 1
if not exist mobile\node_modules call npm.cmd --prefix mobile ci
if errorlevel 1 exit /b 1
if /i "%~1"=="--built" goto serve
call npm.cmd --prefix frontend run build
if errorlevel 1 exit /b 1
call npm.cmd --prefix mobile run build:web
if errorlevel 1 exit /b 1
:serve
if not exist frontend\dist\index.html exit /b 1
if not exist mobile\dist\web\manifest.webmanifest exit /b 1
cd backend
set "NODE_ENV=development"
set "PORT=4100"
set "BIND_ADDRESS=127.0.0.1"
set "APP_BASE_DOMAIN=localhost"
set "WEB_URL_TEMPLATE=http://{slug}.localhost:4100"
set "VENDOR_WEB_URL=http://vendor.localhost:4100/vendor-console"
set "WEB_DIST_DIR=../frontend/dist"
set "MEMBER_WEB_DIST_DIR=../mobile/dist/web"
set "VERCEL=0"
echo Operator  http://vendor.localhost:4100/vendor-console
echo Members   http://localhost:4100/member-app/
echo Gym       http://ironclub.localhost:4100/admin
node --env-file=.env --import tsx src/server.ts
