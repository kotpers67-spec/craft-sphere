Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public class WindowCapture {
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBkgnd, uint nFlags);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public static bool Capture(IntPtr hWnd, string filePath) {
        ShowWindow(hWnd, 9); // SW_RESTORE
        ShowWindow(hWnd, 3); // SW_MAXIMIZE
        SetForegroundWindow(hWnd);

        RECT rect;
        GetWindowRect(hWnd, out rect);
        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;

        if (width <= 0 || height <= 0) {
            width = 1366;
            height = 860;
        }

        using (Bitmap bmp = new Bitmap(width, height)) {
            using (Graphics g = Graphics.FromImage(bmp)) {
                IntPtr hdc = g.GetHdc();
                try {
                    // 2 = PW_RENDERFULLCONTENT
                    PrintWindow(hWnd, hdc, 2);
                } finally {
                    g.ReleaseHdc(hdc);
                }
            }
            bmp.Save(filePath, ImageFormat.Png);
        }
        return true;
    }
}
"@ -ReferencedAssemblies System.Drawing

$p = Get-Process -Name "electron" | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1

if ($p) {
    $out = "C:\Users\kotpe\.gemini\antigravity\brain\5ab16674-0f98-4423-b48a-8daa8958d50a\craftsphere_desktop_window.png"
    [WindowCapture]::Capture($p.MainWindowHandle, $out)
    Write-Output "WINDOW_CAPTURED_SUCCESS: $out (Handle: $($p.MainWindowHandle))"
} else {
    Write-Output "ELECTRON_WINDOW_HANDLE_NOT_FOUND"
}
