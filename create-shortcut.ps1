$ErrorActionPreference = 'Stop'

# Resolve paths from this script so it also works after moving the project.
$projectPath = $PSScriptRoot
$launcherPath = Join-Path $projectPath '启动学习平台.bat'
$iconPath = Join-Path $projectPath 'static\pystep.ico'
if (!(Test-Path -LiteralPath $launcherPath) -or !(Test-Path -LiteralPath $iconPath)) {
    throw '找不到启动脚本或图标，请在完整的学习平台目录中运行。'
}

$shell = New-Object -ComObject WScript.Shell
$desktopPath = [Environment]::GetFolderPath('Desktop')
$destinations = @($projectPath, $desktopPath) | Select-Object -Unique
foreach ($destination in $destinations) {
    $shortcutPath = Join-Path $destination 'PyStep 学习平台.lnk'
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $env:ComSpec
    $shortcut.Arguments = '/c ""' + $launcherPath + '""'
    $shortcut.WorkingDirectory = $projectPath
    $shortcut.IconLocation = $iconPath + ',0'
    $shortcut.Description = '启动 PyStep 本地学习平台并打开浏览器'
    $shortcut.WindowStyle = 7
    $shortcut.Save()
    Write-Host ('已创建：' + $shortcutPath)
}
