Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public class ElectronWindowHelper {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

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

    public static List<IntPtr> GetWindowsForPid(uint targetPid) {
        List<IntPtr> list = new List<IntPtr>();
        EnumWindows((hWnd, lParam) => {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == targetPid) {
                list.Add(hWnd);
            }
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static void ShowAndCapture(IntPtr hWnd, string outPath) {
        ShowWindow(hWnd, 9); // SW_RESTORE
        ShowWindow(hWnd, 3); // SW_MAXIMIZE
        BringWindowToTop(hWnd);
        SetForegroundWindow(hWnd);

        RECT rect;
        GetWindowRect(hWnd, out rect);
        int w = rect.Right - rect.Left;
        int h = rect.Bottom - rect.Top;
        if (w <= 0 || h <= 0) {
            w = 1366;
            h = 860;
        }

        using (Bitmap bmp = new Bitmap(w, h)) {
            using (Graphics g = Graphics.FromImage(bmp)) {
                IntPtr hdc = g.GetHdc();
                try {
                    PrintWindow(hWnd, hdc, 2);
                } finally {
                    g.ReleaseHdc(hdc);
                }
            }
            bmp.Save(outPath, ImageFormat.Png);
        }
    }
}
"@ -ReferencedAssemblies System.Drawing

$pids = @(8888, 16224, 22808, 23828)
$allHwnds = [System.Collections.Generic.List[IntPtr]]::new()

foreach ($procId in $pids) {
    $hwnds = [ElectronWindowHelper]::GetWindowsForPid($procId)
    foreach ($h in $hwnds) {
        $allHwnds.Add($h)
        Write-Host "PID $procId has HWND: $h"
    }
}

if ($allHwnds.Count -gt 0) {
    $target = $allHwnds[0]
    $out = "C:\Users\kotpe\.gemini\antigravity\brain\5ab16674-0f98-4423-b48a-8daa8958d50a\craftsphere_desktop_window.png"
    [ElectronWindowHelper]::ShowAndCapture($target, $out)
    Write-Host "CAPTURED_APP_WINDOW: $out (HWND: $target)"
} else {
    Write-Host "NO_HWNDS_FOR_PIDS"
}
