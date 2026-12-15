@echo off
rem Manual dictation test. Usage: try-dictation.cmd [paste^|type]
set "METHOD=%~1"
if not defined METHOD set "METHOD=paste"
"%~dp0target\release\trn01-overlay.exe" manual %METHOD%
