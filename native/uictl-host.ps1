# uictl-host.ps1 -- Chrome Native Messaging 宿主：真实鼠标/键盘注入
# 协议：stdin  4 字节小端长度 + UTF-8 JSON；stdout 同格式回包
$ErrorActionPreference = 'Stop'

# 让本进程按物理像素取图（150% 缩放的屏上，不感知会拿到被降采样的糊图）
Add-Type -Namespace UIH -Name Dpi -MemberDefinition '[System.Runtime.InteropServices.DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v);'
[UIH.Dpi]::SetProcessDpiAwareness(2) | Out-Null
Add-Type -AssemblyName System.Drawing

Add-Type -Namespace UIH -Name N -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; public KEYBDINPUT ki; }
[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
[DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int cb);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);

static readonly System.Random R = new System.Random();

public static int[] Screen { get { return new int[] { GetSystemMetrics(0), GetSystemMetrics(1) }; } }

public static int[] Pos() { POINT p; GetCursorPos(out p); return new int[] { p.X, p.Y }; }

// 关键：用 MOUSEEVENTF_MOVE 相对位移驱动，不要用 SetCursorPos。
// SetCursorPos 只挪光标，很多程序（含 Chrome）收不到 WM_MOUSEMOVE，页面的 :hover / mouseover 不会触发。
public static void RelMove(int dx, int dy) {
  if (dx == 0 && dy == 0) return;
  INPUT[] a = new INPUT[1];
  a[0].type = 0; a[0].mi.dx = dx; a[0].mi.dy = dy; a[0].mi.dwFlags = 0x0001;
  SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
}

public static void Move(int x, int y, int steps) {
  POINT p; GetCursorPos(out p);
  int sx = p.X, sy = p.Y;
  if (steps < 4) steps = 4;
  double c1x = sx + (x - sx) * 0.25 + (R.NextDouble() - 0.5) * 80;
  double c1y = sy + (y - sy) * 0.25 + (R.NextDouble() - 0.5) * 80;
  double c2x = sx + (x - sx) * 0.78 + (R.NextDouble() - 0.5) * 80;
  double c2y = sy + (y - sy) * 0.78 + (R.NextDouble() - 0.5) * 80;
  for (int i = 1; i <= steps; i++) {
    double t = (double)i / steps;
    double e = t < 0.5 ? 2 * t * t : 1 - System.Math.Pow(-2 * t + 2, 2) / 2;
    double u = 1 - e;
    int bx = (int)(u*u*u*sx + 3*u*u*e*c1x + 3*u*e*e*c2x + e*e*e*x);
    int by = (int)(u*u*u*sy + 3*u*u*e*c1y + 3*u*e*e*c2y + e*e*e*y);
    GetCursorPos(out p);
    RelMove(bx - p.X, by - p.Y);
    System.Threading.Thread.Sleep(6 + R.Next(10));
  }
  // 精确落点仍然用 SetCursorPos（不受鼠标加速影响）
  SetCursorPos(x, y);
  System.Threading.Thread.Sleep(20);
  // 再补一次"真实移动"消息：相对丢 1px 再丢回来，净位移为零，
  // 但目标窗口会收到 WM_MOUSEMOVE，:hover / mouseover 才会真的触发
  for (int k = 0; k < 2; k++) {
    RelMove(1, 0); System.Threading.Thread.Sleep(8);
    RelMove(-1, 0); System.Threading.Thread.Sleep(8);
  }
  GetCursorPos(out p);
  if (System.Math.Abs(p.X - x) > 2 || System.Math.Abs(p.Y - y) > 2) SetCursorPos(x, y);
  System.Threading.Thread.Sleep(30 + R.Next(50));
}

public static void Click(int x, int y, int button) {
  Move(x, y, 26);
  uint down = button == 2 ? 0x0008u : (button == 3 ? 0x0020u : 0x0002u);
  uint up   = button == 2 ? 0x0010u : (button == 3 ? 0x0040u : 0x0004u);
  INPUT[] a = new INPUT[2];
  a[0].type = 0; a[0].mi.dwFlags = down;
  a[1].type = 0; a[1].mi.dwFlags = up;
  SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
  System.Threading.Thread.Sleep(60 + R.Next(90));
}

public static void Wheel(int delta) {
  INPUT[] a = new INPUT[1];
  a[0].type = 0; a[0].mi.dwFlags = 0x0800; a[0].mi.mouseData = (uint)delta;
  SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
}

public static void Type(string s) {
  foreach (char c in s) {
    INPUT[] a = new INPUT[2];
    a[0].type = 1; a[0].ki.wScan = (ushort)c; a[0].ki.dwFlags = 0x0004;
    a[1].type = 1; a[1].ki.wScan = (ushort)c; a[1].ki.dwFlags = 0x0004 | 0x0002;
    SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
    int d = 32 + R.Next(70);                 // 基准 32-100ms，接近普通人录入速度
    if (R.NextDouble() < 0.07) d += 120 + R.Next(260);   // 偶发思考停顿
    else if (R.NextDouble() < 0.25) d = 12 + R.Next(20); // 偶发连打
    System.Threading.Thread.Sleep(d);
  }
}

public static void Key(ushort vk) {
  INPUT[] a = new INPUT[2];
  a[0].type = 1; a[0].ki.wVk = vk;
  a[1].type = 1; a[1].ki.wVk = vk; a[1].ki.dwFlags = 0x0002;
  SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
}
'@

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Read-Exact([int]$n) {
  $buf = New-Object byte[] $n
  $got = 0
  while ($got -lt $n) {
    $r = $stdin.Read($buf, $got, $n - $got)
    if ($r -le 0) { return $null }
    $got += $r
  }
  return $buf
}

$script:Mid = $null

function Reply($obj) {
  if ($null -ne $script:Mid) { $obj['id'] = $script:Mid }
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $len = [BitConverter]::GetBytes([int]$bytes.Length)
  $stdout.Write($len, 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

while ($true) {
  $head = Read-Exact 4
  if ($null -eq $head) { break }
  $len = [BitConverter]::ToInt32($head, 0)
  if ($len -le 0 -or $len -gt 1048576) { break }
  $body = Read-Exact $len
  if ($null -eq $body) { break }

  try {
    $msg = [Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
    $script:Mid = $msg.id
    $kind = [string]$msg.kind
    switch ($kind) {
      'ping' {
        $s = [UIH.N]::Screen
        $p = [UIH.N]::Pos()
        Reply @{ ok = $true; screen = @{ w = $s[0]; h = $s[1] }; cursor = @{ x = $p[0]; y = $p[1] }; pid = $PID }
      }
      'click' {
        [UIH.N]::Click([int]$msg.x, [int]$msg.y, [int]($msg.button))
        $p = [UIH.N]::Pos()
        Reply @{ ok = $true; at = @{ x = $p[0]; y = $p[1] } }
      }
      'move' {
        [UIH.N]::Move([int]$msg.x, [int]$msg.y, [int]($msg.steps))
        $p = [UIH.N]::Pos()
        Reply @{ ok = $true; at = @{ x = $p[0]; y = $p[1] } }
      }
      'type' {
        [UIH.N]::Type([string]$msg.text)
        Reply @{ ok = $true; chars = ([string]$msg.text).Length }
      }
      'key' {
        [UIH.N]::Key([uint16]$msg.vk)
        Reply @{ ok = $true }
      }
      'shot' {
        $x = [int]$msg.x; $y = [int]$msg.y; $w = [int]$msg.w; $h = [int]$msg.h
        $sc = if ($msg.scale) { [double]$msg.scale } else { 1 }
        $fmt = [string]$msg.format
        $bmp = New-Object System.Drawing.Bitmap $w, $h
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size $w, $h))
        $g.Dispose()
        if ($sc -ne 1) {
          $big = New-Object System.Drawing.Bitmap ([int]($w * $sc)), ([int]($h * $sc))
          $g2 = [System.Drawing.Graphics]::FromImage($big)
          $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
          $g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
          $g2.DrawImage($bmp, 0, 0, $big.Width, $big.Height)
          $g2.Dispose(); $bmp.Dispose(); $bmp = $big
        }
        $ms = New-Object System.IO.MemoryStream
        if ($fmt -eq 'png') {
          $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
          $mime = 'image/png'
        } else {
          $enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
          $ps = New-Object System.Drawing.Imaging.EncoderParameters(1)
          $ps.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]88)
          $bmp.Save($ms, $enc, $ps)
          $mime = 'image/jpeg'
        }
        $b64 = [Convert]::ToBase64String($ms.ToArray())
        $ms.Dispose()
        # Native Messaging 单条消息上限 1MB，超了就压成 JPEG 再发，别让浏览器截断
        if ($b64.Length -gt 900000) {
          $ms2 = New-Object System.IO.MemoryStream
          $enc2 = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
          $ps2 = New-Object System.Drawing.Imaging.EncoderParameters(1)
          $ps2.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]82)
          $bmp.Save($ms2, $enc2, $ps2)
          $b64 = [Convert]::ToBase64String($ms2.ToArray())
          $ms2.Dispose()
          $mime = 'image/jpeg'
        }
        $bmp.Dispose()
        Reply @{ ok = $true; mime = $mime; bytes = $b64.Length; data = $b64 }
      }
      'wheel' {
        [UIH.N]::Wheel([int]$msg.delta)
        Reply @{ ok = $true }
      }
      default {
        Reply @{ ok = $false; error = ('unknown kind: ' + $kind) }
      }
    }
  } catch {
    Reply @{ ok = $false; error = $_.Exception.Message }
  }
}