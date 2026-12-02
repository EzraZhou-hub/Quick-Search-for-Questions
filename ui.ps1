# ui.ps1  --  鼠标/键盘/截图 工具箱（纯 Win32，无依赖）
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

if (-not ('UI' -as [type])) {
Add-Type -Namespace UI -Name Native -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; public KEYBDINPUT ki; }
[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }

[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, System.UIntPtr e);
[DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int cb);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

public static void Click(int x, int y) {
  SetCursorPos(x, y);
  System.Threading.Thread.Sleep(40);
  INPUT[] a = new INPUT[2];
  a[0].type = 0; a[0].mi.dwFlags = 0x0002;          // LEFTDOWN
  a[1].type = 0; a[1].mi.dwFlags = 0x0004;          // LEFTUP
  SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
}
public static void Write(string s) {
  foreach (char c in s) {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].ki.wScan = (ushort)c; a[0].ki.dwFlags = 0x0004;  // KEYEVENTF_UNICODE
    a[1].type = 1; a[1].ki.wScan = (ushort)c; a[1].ki.dwFlags = 0x0004 | 0x0002;
    SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
    System.Threading.Thread.Sleep(12);
  }
}
public static void Key(ushort vk) {
  INPUT[] a = new INPUT[2];
  a[0].type = 1; a[0].ki.wVk = vk;
  a[1].type = 1; a[1].ki.wVk = vk; a[1].ki.dwFlags = 0x0002;
  SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
}
'@ -PassThru | Out-Null
}
Add-Type -AssemblyName System.Windows.Forms | Out-Null
Add-Type -AssemblyName System.Drawing | Out-Null

function Shot([string]$path = "D:\zhou\Desktop\zhuyao\11\now.png") {
  $r = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.X, $r.Y, 0, 0, $bmp.Size)
  $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  return $path
}
function Cursor-Pos { $p = New-Object UI.Native+POINT; [UI.Native]::GetCursorPos([ref]$p) | Out-Null; return "$($p.X),$($p.Y)" }

# 人类化轨迹：三次贝塞尔 + ease-in-out，随机抖动与停顿
function Move-Human([int]$x, [int]$y, [int]$steps = 28) {
  $p = New-Object UI.Native+POINT; [UI.Native]::GetCursorPos([ref]$p) | Out-Null
  $sx = $p.X; $sy = $p.Y
  $rnd = New-Object System.Random
  $c1x = $sx + ($x-$sx)*(0.2 + $rnd.NextDouble()*0.15) + ($rnd.NextDouble()-0.5)*90
  $c1y = $sy + ($y-$sy)*(0.2 + $rnd.NextDouble()*0.15) + ($rnd.NextDouble()-0.5)*90
  $c2x = $sx + ($x-$sx)*(0.7 + $rnd.NextDouble()*0.15) + ($rnd.NextDouble()-0.5)*90
  $c2y = $sy + ($y-$sy)*(0.7 + $rnd.NextDouble()*0.15) + ($rnd.NextDouble()-0.5)*90
  for ($i = 1; $i -le $steps; $i++) {
    $t = $i / $steps
    $e = if ($t -lt 0.5) { 2*$t*$t } else { 1 - [Math]::Pow(-2*$t+2, 2)/2 }
    $u = 1 - $e
    $bx = [int]($u*$u*$u*$sx + 3*$u*$u*$e*$c1x + 3*$u*$e*$e*$c2x + $e*$e*$e*$x)
    $by = [int]($u*$u*$u*$sy + 3*$u*$u*$e*$c1y + 3*$u*$e*$e*$c2y + $e*$e*$e*$y)
    [UI.Native]::SetCursorPos($bx, $by) | Out-Null
    Start-Sleep -Milliseconds ($rnd.Next(6, 16))
  }
  [UI.Native]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds $rnd.Next(60, 160)
}

function Click-At([int]$x, [int]$y) { Move-Human $x $y; [UI.Native]::Click($x, $y); Start-Sleep -Milliseconds 120 }
function Type-Text([string]$s) { [UI.Native]::Write($s); Start-Sleep -Milliseconds 150 }
function Press-Enter { [UI.Native]::Key(0x0D); Start-Sleep -Milliseconds 150 }
function Press-Tab { [UI.Native]::Key(0x09); Start-Sleep -Milliseconds 120 }
