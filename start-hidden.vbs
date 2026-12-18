' Stupid Chess - silent launcher (no console window).
' Already running on port 4747? Just opens the browser.
' Otherwise starts the server hidden with AUTO_EXIT=1, so it shuts itself down
' a few seconds after the last Stupid Chess tab is closed.
Option Explicit
Dim sh, fso, dir, url, i
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://localhost:4747/"

' Port check via netstat: instant, unlike an HTTP probe (Windows takes ~2 s to refuse a closed localhost port).
Function IsUp()
  IsUp = (sh.Run("cmd /c netstat -ano -p tcp | findstr /r /c:"":4747 .*LISTENING"" >nul", 0, True) = 0)
End Function

If IsUp() Then
  sh.Run url, 1, False
  WScript.Quit 0
End If

If sh.Run("cmd /c where node >nul 2>nul", 0, True) <> 0 Then
  MsgBox "Node.js 18+ is required to run Stupid Chess." & vbCrLf & "Get it from https://nodejs.org", vbExclamation, "Stupid Chess"
  WScript.Quit 1
End If

sh.CurrentDirectory = dir
sh.Environment("PROCESS")("AUTO_EXIT") = "1"
sh.Run "node server\server.js", 0, False

For i = 1 To 40
  WScript.Sleep 250
  If IsUp() Then Exit For
Next
If Not IsUp() Then
  MsgBox "Stupid Chess did not start. Run start-console.bat to see the error.", vbExclamation, "Stupid Chess"
  WScript.Quit 1
End If
sh.Run url, 1, False
