$ErrorActionPreference = "Stop"
$root = if ($env:TG3D_ROOT) { $env:TG3D_ROOT } else { "G:/models/tg3d" }
$dir = Join-Path $root "astra/bases"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
# VRoid Project samples. The hashes also pin the vertex indices used in fit.js.
$models = @{
    "base-female" = "1995F174F6C8F2211F3C56C9E5FE4F9DAF27EE5E648F129479582A259238149B"
    "base-male" = "AB9AF434A229283C192546486F9E6EB9CD855BF7D8D45B5037AC211938CB903C"
    "hair-sample-female" = "D9EF39F04E54B3684D31A8DB47EFE4C2537B80F1BC15DEDCE3AE3D1D2ACEBDA2"
}
foreach ($name in $models.Keys) {
    $file = Join-Path $dir "$name.vrm"
    if (!(Test-Path -LiteralPath $file)) {
        $uri = [Uri]"https://handy.moe/3d/files/$name.vrm"
        $options = @{ Uri=$uri; TimeoutSec=120; UseBasicParsing=$true }
        $proxy = [System.Net.WebRequest]::DefaultWebProxy.GetProxy($uri)
        if ($proxy -and $proxy -ne $uri) { $options.Proxy = $proxy }
        $tmp = "$file.$PID.part"
        try {
            Invoke-WebRequest @options -OutFile $tmp
            if ((Get-FileHash -LiteralPath $tmp).Hash -ne $models[$name]) { throw "Unexpected file for $name" }
            Move-Item -LiteralPath $tmp -Destination $file
        } finally {
            if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp }
        }
    }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $models[$name]) { throw "Unexpected local asset $file" }
    Write-Output "Verified $name"
}
