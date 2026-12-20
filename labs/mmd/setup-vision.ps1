# Download the two official Qwen weights once. This does not change PATH,
# replace the existing llama.cpp installation or install a system driver.
param(
  [string]$Server,
  [string]$Proxy,
  [string]$Python = "python",
  [switch]$Cuda12
)
$ErrorActionPreference = "Stop"
$root = if ($env:TG3D_ROOT) { $env:TG3D_ROOT } else { "G:\models\tg3d" }
$folder = Join-Path $root "vision"
$runtime = Join-Path $folder "runtime.txt"
if (!$Server) { $Server = $env:TG3D_LLAMA_SERVER }
if (!$Server -and (Test-Path -LiteralPath $runtime)) {
  $Server = (Get-Content -LiteralPath $runtime -Raw).Trim()
}
if (!$Server) { $Server = (Get-Command llama-server.exe -ErrorAction SilentlyContinue).Source }
if (!$Server -or !(Test-Path -LiteralPath $Server -PathType Leaf)) {
  throw "请通过 -Server 指定可运行 Qwen3-VL 的 llama-server.exe"
}
$Server = (Resolve-Path -LiteralPath $Server).Path
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$base = "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/1cd86afb9a95c410a6038ab3b40d8b578c892266"
$files = @{
  "Qwen3VL-4B-Instruct-Q4_K_M.gguf" = "66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a"
  "mmproj-Qwen3VL-4B-Instruct-F16.gguf" = "256f3a43bd4205ffef48d6b92715e1e70b5b0e9aef06522584967513a9985331"
}
$proxyArgs = @()
if ($Proxy) { $proxyArgs = @("--proxy",$Proxy) }
foreach ($name in $files.Keys) {
  $file = Join-Path $folder $name
  $pending = "$file.part"
  if (!(Test-Path -LiteralPath $file)) {
    & curl.exe @proxyArgs --fail --location --retry 3 --continue-at - --output $pending "$base/$name"
    if ($LASTEXITCODE -ne 0) { throw "$name 下载未完成" }
    if ((Get-FileHash -LiteralPath $pending).Hash -ne $files[$name]) { throw "$name 校验失败" }
    Rename-Item -LiteralPath $pending -NewName $name
  } elseif ((Get-FileHash -LiteralPath $file).Hash -ne $files[$name]) {
    throw "$name 已存在且校验失败，请检查文件"
  }
}
$cuda = Join-Path $folder "cuda12"
if ($Cuda12 -and !(Test-Path -LiteralPath "$cuda\nvidia\cublas\bin\cublas64_12.dll")) {
  & $Python -m pip install @proxyArgs --no-deps --only-binary=:all: --target $cuda nvidia-cuda-runtime-cu12==12.9.79 nvidia-cublas-cu12==12.9.2.10
  if ($LASTEXITCODE -ne 0) { throw "CUDA 运行库安装失败" }
}
$old = $env:PATH
try {
  $env:PATH = "$cuda\nvidia\cublas\bin;$cuda\nvidia\cuda_runtime\bin;$old"
  & $Server --list-devices
  if ($LASTEXITCODE -ne 0) { throw "llama-server 运行失败" }
} finally { $env:PATH = $old }
Set-Content -LiteralPath $runtime -Value $Server -Encoding utf8
Write-Output "视觉评审已准备好，启动 node serve.mjs 即可。"
