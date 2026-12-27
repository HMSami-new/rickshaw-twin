@echo off
title Smart E-Rickshaw Circuit Workbench
echo Starting Smart E-Rickshaw Single-Bay Circuit Workbench...
echo Opening http://127.0.0.1:3000 in your browser...
start "" http://127.0.0.1:3000
node "%~dp0workbench\server.js"
pause
