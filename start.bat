@echo off
rem Launches Stupid Chess silently in the background (see start-hidden.vbs).
rem The server closes itself a few seconds after you close the last Stupid Chess tab.
rem Use start-console.bat instead if you want to see the server log.
start "" wscript.exe "%~dp0start-hidden.vbs"
