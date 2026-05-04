$lines = Get-Content 'public\index.html'
$keep = @($lines[0..1559])
$keep += $lines[2177..($lines.Length-1)]
$keep | Set-Content 'public\index.html'
Write-Host "Fixed: Removed duplicate buildMonitoringCardsHtml function"
