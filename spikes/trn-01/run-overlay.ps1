# Launches isolated instances of each app, runs the overlay probe against them
# and checks the text that actually arrived. Takes over focus while it runs.
# Notepad is excluded: it restores the user's own tabs, so it cannot be isolated.
param([string[]]$Only = @('chrome', 'vscode', 'textbox', 'textbox-busy', 'textbox-reader', 'textbox-hung', 'textbox-readonly', 'focus-moved'), [string[]]$Methods = @('type', 'paste'))
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'target\release\trn01-overlay.exe'
$work = Join-Path $PSScriptRoot ('.results\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force $work | Out-Null
$utf8 = New-Object Text.UTF8Encoding $false
$rows = @()

function Invoke-Probe([string]$marker, [string]$method, [string[]]$flags) {
  $out = Join-Path $work "$marker.json"
  $p = Start-Process $exe -ArgumentList (@($marker, $method, "`"$out`"") + $flags) -PassThru
  if (-not $p.WaitForExit(60000)) { $p.Kill(); throw 'probe timed out' }
  [IO.File]::ReadAllText($out, $utf8) | ConvertFrom-Json
}
function Stop-Profile([string]$name, [string]$dir) {
  Get-CimInstance Win32_Process -Filter "Name='$name'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($dir) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

foreach ($app in $Only) {
  foreach ($method in $Methods) {
    $marker = "trn01-$app-$method"
    $got = $null; $r = $null; $err = $null; $form = $null; $reader = $null
    $file = Join-Path $work "$marker.txt"
    $profileDir = Join-Path $work "$marker-profile"
    try {
      # A made-up clipboard, so a defect can never cost the user their own.
      Add-Type -AssemblyName System.Windows.Forms
      $clip = New-Object Windows.Forms.DataObject
      $clip.SetData('UnicodeText', "trn01 original clipboard $marker")
      $clip.SetData('HTML Format', "Version:0.9 trn01 $marker")
      $clip.SetData('ExcludeClipboardContentFromMonitorProcessing', (New-Object IO.MemoryStream (, [byte[]](0, 0, 0, 0))))
      [Windows.Forms.Clipboard]::SetDataObject($clip, $true, 20, 50)
      switch ($app) {
        'chrome' {
          $page = Join-Path $work "$marker.html"
          $html = "<!doctype html><meta charset=utf-8><title>$marker|</title><textarea autofocus rows=8 cols=60></textarea><script>const t=document.querySelector('textarea');t.oninput=()=>document.title='$marker|'+t.value+'|'</script>"
          [IO.File]::WriteAllText($page, $html, $utf8)
          $chrome = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe').'(default)'
          Start-Process $chrome "--user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check --new-window `"file:///$($page.Replace('\','/'))`""
          $r = Invoke-Probe $marker $method @()
          if ($r.title) { $got = $r.title.Split('|')[1] }
        }
        'vscode' {
          [IO.File]::WriteAllText($file, '', $utf8)
          $code = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe'
          Start-Process $code "--user-data-dir=`"$profileDir`" --extensions-dir=`"$profileDir-ext`" --skip-welcome --skip-release-notes --disable-workspace-trust --new-window `"$file`""
          $r = Invoke-Probe $marker $method @('save')
          $got = [IO.File]::ReadAllText($file, $utf8)
        }
        { $_ -like 'textbox*' -or $_ -eq 'focus-moved' } {
          # A classic Win32 text box in its own process; it saves on every change.
          # busy: freezes 2 s when insertion begins. reader: busy, plus a clipboard tool polling.
          # hung: still frozen when the deadline passes. readonly: never accepts the paste.
          $freeze = switch ($app) { 'textbox-busy' { 2 } 'textbox-reader' { 2 } 'textbox-hung' { 4 } default { 0 } }
          if ($app -in 'textbox-hung', 'textbox-readonly') { $env:TRN_DEADLINE_MS = 1000 }
          if ($app -eq 'textbox-reader') {
            $poll = 'Add-Type -AssemblyName System.Windows.Forms; while ($true) { try { [void][Windows.Forms.Clipboard]::GetText() } catch {}; Start-Sleep -Milliseconds 40 }'
            $reader = Start-Process powershell "-NoProfile -STA -WindowStyle Hidden -EncodedCommand $([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($poll)))" -PassThru
          }
          $busy = if ($freeze) { '$b.Add_KeyDown({ if (-not $script:s -and $_.KeyCode -ne ''Menu'' -and $_.KeyCode -ne ''Escape'' -and -not $_.Alt) { $script:s = 1; [Threading.Thread]::Sleep(' + $freeze + '000) } });' } elseif ($app -eq 'textbox-readonly') { '$b.ReadOnly = $true;' } else { '' }
          $src = "Add-Type -AssemblyName System.Windows.Forms; `$f = New-Object Windows.Forms.Form; `$f.Text = '$marker'; `$b = New-Object Windows.Forms.TextBox; `$b.Multiline = `$true; `$b.Dock = 'Fill'; `$f.Controls.Add(`$b); $busy `$b.Add_TextChanged({ [IO.File]::WriteAllText('$file', `$b.Text) }); [void]`$f.ShowDialog()"
          $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($src))
          [IO.File]::WriteAllText($file, '', $utf8)
          $form = Start-Process powershell "-NoProfile -STA -WindowStyle Hidden -EncodedCommand $enc" -PassThru
          $flags = @(if ($app -eq 'focus-moved') { 'move-focus' })
          $r = Invoke-Probe $marker $method $flags
          if ($freeze) { Start-Sleep 3 }
          $got = [IO.File]::ReadAllText($file, $utf8)
        }
      }
    } catch { $err = $_.Exception.Message }
    finally {
      $env:TRN_DEADLINE_MS = $null
      if ($reader) { Stop-Process -Id $reader.Id -Force -ErrorAction SilentlyContinue }
      if ($form) { Stop-Process -Id $form.Id -Force -ErrorAction SilentlyContinue }
      if ($app -eq 'chrome') { Stop-Profile 'chrome.exe' $profileDir }
      if ($app -eq 'vscode') { Stop-Profile 'Code.exe' $profileDir }
    }
    if ($r.error) { $err = $r.error }
    $want = if ($app -in 'focus-moved', 'textbox-readonly') { '' } else { $r.expected }
    $rows += [pscustomobject]@{
      app = $app; method = $method; pass = ($null -eq $err -and $got -ceq $want -and
        $(if ($method -eq 'paste' -and $app -in 'textbox-hung', 'textbox-readonly', 'textbox-reader') { $r.outcome -in 'Pasted', 'LeftOnClipboard' } else { $r.clipboardKept }))
      clipboardText = $(if ([Windows.Forms.Clipboard]::GetText() -ceq "trn01 original clipboard $marker") { 'original' } else { 'CHANGED' })
      outcome = $r.outcome; reads = ($r.reads -join '; '); clipboardKept = $r.clipboardKept
      hotkeyTarget = $r.capturedTarget; noActivate = $r.noActivateStyle
      focusOnShow = $r.focusKeptOnShow; clicked = $r.overlayClicked; focusOnClick = $r.focusKeptOnClick
      insertMs = $r.insertMs; insertError = $r.insertError; error = $err
      # Unexpected text could be the user's own clipboard, so record only its length.
      got = $(if ($got -ceq $want) { 'as expected' } else { "unexpected, $("$got".Length) characters" })
    }
  }
}
[IO.File]::WriteAllText((Join-Path $work 'summary.json'), ($rows | ConvertTo-Json), $utf8)
$rows | ConvertTo-Json
