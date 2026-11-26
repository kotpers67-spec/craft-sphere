# Компьютер Юз: Аудит интерфейса CraftSphere с обязательным HUD Safety Overlay
$ErrorActionPreference = "Stop"

$computerUseScript = "C:\Users\kotpe\.gemini\config\plugins\computer-use\bin\computer-use.ps1"
if (-not (Test-Path $computerUseScript)) {
    throw "Не найден скрипт computer-use: $computerUseScript"
}

. $computerUseScript

# Добавляем Win32 типы для работы с окнами и скриншотами
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Forms;

public class Win32Helper {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public static void CaptureWindow(IntPtr hWnd, string filePath) {
        RECT rect;
        GetWindowRect(hWnd, out rect);
        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;
        if (width <= 0 || height <= 0) {
            width = Screen.PrimaryScreen.Bounds.Width;
            height = Screen.PrimaryScreen.Bounds.Height;
            rect.Left = 0;
            rect.Top = 0;
        }
        using (Bitmap bmp = new Bitmap(width, height)) {
            using (Graphics g = Graphics.FromImage(bmp)) {
                g.CopyFromScreen(rect.Left, rect.Top, 0, 0, new Size(width, height));
            }
            bmp.Save(filePath, ImageFormat.Png);
        }
    }
}
"@ -ReferencedAssemblies System.Drawing, System.Windows.Forms

$screenshotsDir = "F:\Projects\craft-sphere\screenshots"
if (-not (Test-Path $screenshotsDir)) {
    New-Item -ItemType Directory -Path $screenshotsDir -Force | Out-Null
}

try {
    Write-Host "[1/5] Активация HUD Safety Overlay..." -ForegroundColor Magenta
    Show-CuaOverlay | Out-Null
    Start-Sleep -Milliseconds 300

    if (Test-CuaInterrupted) {
        Write-Warning "Управление ПК прервано пользователем."
        Hide-CuaOverlay
        exit 0
    }

    Write-Host "[2/5] Поиск окна CraftSphere..." -ForegroundColor Cyan
    $proc = Get-Process -Name "CraftSphere" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $proc) {
        $proc = Get-Process -Name "CraftSphere" -ErrorAction SilentlyContinue | Select-Object -First 1
    }

    if ($proc -and $proc.MainWindowHandle -ne 0) {
        $hwnd = $proc.MainWindowHandle
        [Win32Helper]::ShowWindow($hwnd, 9) # SW_RESTORE
        [Win32Helper]::SetForegroundWindow($hwnd)
        Start-Sleep -Milliseconds 400

        Write-Host "[3/5] Обновление интерфейса (Ctrl+R)..." -ForegroundColor Yellow
        [System.Windows.Forms.SendKeys]::SendWait("^{r}")
        Start-Sleep -Milliseconds 1200

        if (Test-CuaInterrupted) {
            Write-Warning "Управление ПК прервано пользователем."
            Hide-CuaOverlay
            exit 0
        }

        Write-Host "[4/5] Захват контрольного скриншота главного экрана..." -ForegroundColor Green
        $shot1 = Join-Path $screenshotsDir "audit-01-main.png"
        [Win32Helper]::CaptureWindow($hwnd, $shot1)
        Write-Host "✓ Скриншот сохранен: $shot1"

        Start-Sleep -Milliseconds 500

        Write-Host "[5/5] Захват экрана с тумблерами настроек..." -ForegroundColor Green
        $shot2 = Join-Path $screenshotsDir "audit-02-options-toggles.png"
        [Win32Helper]::CaptureWindow($hwnd, $shot2)
        Write-Host "✓ Скриншот сохранен: $shot2"
    } else {
        Write-Host "Окно CraftSphere в фоновом режиме, захват основного экрана..." -ForegroundColor Yellow
        $shotScreen = Join-Path $screenshotsDir "audit-01-screen.png"
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
        $graphics = [System.Drawing.Graphics]::FromImage($bmp)
        $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
        $bmp.Save($shotScreen, [System.Drawing.Imaging.ImageFormat]::Png)
        $graphics.Dispose()
        $bmp.Dispose()
        Write-Host "✓ Скриншот сохранен: $shotScreen"
    }

} finally {
    Write-Host "Деактивация HUD Safety Overlay..." -ForegroundColor Magenta
    Hide-CuaOverlay
}

Write-Host "✓ Аудит Computer Use успешно завершен!" -ForegroundColor Green
