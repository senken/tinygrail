# For the Windows ComfyUI portable environment described in README.md.
$ErrorActionPreference = 'Stop'
$root = if ($env:TG3D_ROOT) { $env:TG3D_ROOT } else { 'G:\models\tg3d' }
$python = if ($env:TG3D_PYTHON) { $env:TG3D_PYTHON } else { 'C:\git\ComfyUI_windows_portable\python_embeded\python.exe' }
$pack = if ($env:TG3D_PACK) { $env:TG3D_PACK } else { 'C:\git\ComfyUI_windows_portable\ComfyUI\custom_nodes\ComfyUI-3D-Pack' }
if (!(Test-Path -LiteralPath $python) -or !(Test-Path -LiteralPath "$pack/Gen_3D_Modules/Hunyuan3D_V2")) {
    throw 'Configure TG3D_PYTHON and TG3D_PACK first.'
}
New-Item -ItemType Directory -Force -Path "$root/sf3d" | Out-Null

function Get-VerifiedMeshAsset($url, $name, $hash) {
    $dest = Join-Path $root $name
    if (Test-Path -LiteralPath $dest) {
        if ((Get-FileHash -LiteralPath $dest).Hash -eq $hash) { return }
        throw "Unexpected hash for $dest. Existing file preserved."
    }
    $proxy = [System.Net.WebRequest]::DefaultWebProxy.GetProxy($url)
    $options = @()
    if ($proxy -and $proxy.AbsoluteUri -ne $url) { $options = @('--proxy', $proxy.AbsoluteUri) }
    $part = "$dest.$PID.part"
    curl.exe -fsSL --retry 2 @options $url -o $part
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $part).Hash -ne $hash) {
        throw "Download or verification failed for $name"
    }
    Move-Item -LiteralPath $part -Destination $dest
}

$base = 'https://huggingface.co/tencent/Hunyuan3D-2mini/resolve/f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6/hunyuan3d-dit-v2-mini-turbo'
Get-VerifiedMeshAsset "$base/config.yaml" 'config.yaml' 'BE28205844DA01BD5D3C5BA5160F5886FB9765D542483F9D12BDA8F17324DB5E'
Get-VerifiedMeshAsset "$base/model.fp16.safetensors" 'model.fp16.safetensors' 'BDBCEF30DD0149A281E17D5B5B1FDAD1122C904E098A42F3100E04E03C247BC4'
$rembg = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0'
Get-VerifiedMeshAsset "$rembg/isnet-anime.onnx" 'isnet-anime.onnx' 'F15622D853E8260172812B657053460E20806F04B9E05147D49AF7BED31A6E99'
Get-VerifiedMeshAsset "$rembg/u2netp.onnx" 'u2netp.onnx' '309C8469258DDA742793DCE0EBEA8E6DD393174F89934733ECC8B14C76F4DDD8'
if (!(Test-Path "$root/sflib/transformers-4.57.3.dist-info") -or !(Test-Path "$root/sflib/huggingface_hub-0.36.0.dist-info")) {
    & $python -m pip install --no-deps --target "$root/sflib" transformers==4.57.3 huggingface-hub==0.36.0
    if ($LASTEXITCODE -ne 0) { throw 'SF3D compatibility package installation failed.' }
}
if (!(Test-Path "$root/sf3d/model.safetensors")) {
    Write-Warning "Stable Fast 3D requires authorized weights in $root/sf3d/model.safetensors"
}
