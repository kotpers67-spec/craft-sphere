Add-Type @"
  using System;
  using System.Runtime.InteropServices;
  public class Win32Helper {
    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  }
"@

$electronProcs = Get-Process -Name "electron", "CraftSphere" -ErrorAction SilentlyContinue
Write-Output "Найдено процессов Electron: $($electronProcs.Count)"

foreach ($p in $electronProcs) {
  if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
    Write-Output "MainWindowHandle найден для процесса $($p.Id): $($p.MainWindowHandle)"
    [Win32Helper]::ShowWindow($p.MainWindowHandle, 3) # SW_MAXIMIZE
    [Win32Helper]::SetForegroundWindow($p.MainWindowHandle)
  }
}
