@echo off
setlocal
cd /d "%~dp0backend"
node --import tsx scripts/first-operator.mjs
