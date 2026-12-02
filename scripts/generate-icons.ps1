$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assetDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\miniprogram\assets'))
[System.IO.Directory]::CreateDirectory($assetDir) | Out-Null
foreach ($active in @($false, $true)) {
  $color = if ($active) { '#A64C2C' } else { '#766255' }
  $suffix = if ($active) { '-active' } else { '' }
  foreach ($name in @('home','gallery','needle','user')) {
    $bitmap = [System.Drawing.Bitmap]::new(80,80)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $pen = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml($color),4)
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    try {
      switch ($name) {
        'home' {
          $graphics.DrawLines($pen,[System.Drawing.Point[]]@([System.Drawing.Point]::new(12,37),[System.Drawing.Point]::new(40,13),[System.Drawing.Point]::new(68,37)))
          $graphics.DrawLines($pen,[System.Drawing.Point[]]@([System.Drawing.Point]::new(19,34),[System.Drawing.Point]::new(19,65),[System.Drawing.Point]::new(61,65),[System.Drawing.Point]::new(61,34)))
          $graphics.DrawRectangle($pen,33,45,14,20)
        }
        'gallery' {
          $graphics.DrawRectangle($pen,14,17,52,47)
          $graphics.DrawEllipse($pen,24,26,10,10)
          $graphics.DrawLines($pen,[System.Drawing.Point[]]@([System.Drawing.Point]::new(16,57),[System.Drawing.Point]::new(34,41),[System.Drawing.Point]::new(44,50),[System.Drawing.Point]::new(54,39),[System.Drawing.Point]::new(65,49)))
        }
        'needle' {
          $graphics.DrawRectangle($pen,21,16,39,50)
          $graphics.DrawLine($pen,31,29,50,29)
          $graphics.DrawLine($pen,31,40,50,40)
          $graphics.DrawLine($pen,31,51,44,51)
        }
        'user' {
          $graphics.DrawEllipse($pen,29,14,23,23)
          $graphics.DrawArc($pen,17,43,47,40,180,180)
          $graphics.DrawLine($pen,17,63,64,63)
        }
      }
      $bitmap.Save((Join-Path $assetDir ($name+$suffix+'.png')),[System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $pen.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }
  }
}
Write-Output 'Generated 8 navigation icons.'
