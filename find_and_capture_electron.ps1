Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public class Win32WindowFinder {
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

    public static List<IntPtr> FindWindowsForPids(uint[] pids) {
        List<IntPtr> result = new List<IntPtr>();
        HashSet<uint> pidSet = new HashSet<uint>(pids);
        EnumWindows((hWnd, lParam) => {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pidSet.Contains(pid)) {
                StringBuilder sbClass = new StringBuilder(256);
                GetClassName(hWnd, sbClass, 256);
                string className = sbClass.ToString();
                
                StringBuilder sbTitle = new StringBuilder(256);
                GetWindowText(hWnd, sbTitle, 256);
                string title = sbTitle.ToString();

                RECT rect;
                GetWindowRect(hWnd, out rect);
                int width = rect.Right - rect.Left;
                int height = rect.Bottom - rect.Top;

                if (width > 200 && height > 200) {
                    Console.WriteLine("Found Candidate Window: HWND=" + hWnd + ", PID=" + pid + ", Class=" + className + ", Title=" + title + ", Size=" + width + "x" + height);
                    result.Add(hWnd);
                }
            }
            return true;
        }, IntPtr.Zero);
        return result;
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
                    PrintWindow(hWnd, hdc, 2); // PW_RENDERFULLCONTENT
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

[uint32[]]$pids = @(Get-Process -Name "electron" -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })

$windows = [Win32WindowFinder]::FindWindowsForPids($pids)

if ($windows.Count -gt 0) {
    $mainHwnd = $windows[0]
    $out = "C:\Users\kotpe\.gemini\antigravity\brain\5ab16674-0f98-4423-b48a-8daa8958d50a\craftsphere_desktop_window.png"
    [Win32WindowFinder]::Capture($mainHwnd, $out)
    Write-Host "SUCCESSFULLY_CAPTURED_CRAFTSPHERE_APP: $out (HWND: $mainHwnd)"
} else {
    Write-Host "NO_CRAFTSPHERE_WINDOW_FOUND"
}
