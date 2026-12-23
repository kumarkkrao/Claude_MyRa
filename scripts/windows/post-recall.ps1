<#
  Post a recall to MERA the way a manufacturer's system would: with its API key.

  Usage, from the claude_myra folder in PowerShell (while start.ps1 is running):
    .\scripts\windows\post-recall.ps1 -Key mera_pk_... -Brand Crunchwell -Name "Honey Oat Granola" -Upc 036000291452

  Optional: -Ref ABC-1 (your recall number; the same number again updates that recall),
            -Title "...", -Lots "L1-L9", -Withdraw (withdraw the recall -Ref instead of posting),
            -Api http://localhost:8787
  Get the key in the admin console: Manufacturers > Organisations > your organisation > New sandbox key.
  Without -Key, the key saved in local-settings.ps1 is used:  $env:MERA_TEST_KEY = 'mera_pk_sb...'
#>
param(
  [string]$Key,
  [string]$Brand,
  [string]$Name,
  [string]$Upc,
  [string]$Ref = ('TEST-' + (Get-Date -Format 'yyyyMMdd-HHmmss')),
  [string]$Title,
  [string]$Lots,
  [switch]$Withdraw,
  [string]$Api = 'http://localhost:8787'
)

if (-not $Key) {
  $settings = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'local-settings.ps1'
  if (Test-Path $settings) { . $settings }
  $Key = $env:MERA_TEST_KEY
}
if (-not $Key) {
  Write-Host "No key. Add -Key mera_pk_..., or save one in local-settings.ps1 as: `$env:MERA_TEST_KEY = 'mera_pk_sb...'" -ForegroundColor Red
  exit 1
}

$headers = @{ Authorization = "Bearer $Key"; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
try {
  if ($Withdraw) {
    $res = Invoke-RestMethod -Method Post -Uri "$Api/v1/partner/recalls/$Ref/withdraw" -Headers $headers
  } else {
    if (-not $Brand -or (-not $Name -and -not $Upc)) { throw 'Give -Brand and a -Name or -Upc.' }
    $product = @{ brand = $Brand; name = $Name; identifiers = @() }
    if ($Upc) { $product.identifiers = @(@{ type = 'UPC'; value = $Upc }) }
    if ($Lots) { $product.lotSpecs = @(@{ kind = 'list'; values = @($Lots -split ',\s*') }) }
    $body = @{
      sourceReference = $Ref
      title = $(if ($Title) { $Title } else { "$Brand $Name recalled (test)" })
      severity = 'class_i'
      countries = @('US')
      publishedAt = (Get-Date -Format 'yyyy-MM-dd')
      products = @($product)
    } | ConvertTo-Json -Depth 6
    $res = Invoke-RestMethod -Method Post -Uri "$Api/v1/partner/recalls" -Headers $headers -ContentType 'application/json' -Body $body
  }
  Write-Host ''
  Write-Host "Recall $Ref : $($res.status)" -ForegroundColor Green
  if ($res.status -eq 'held_for_review') {
    Write-Host 'Held for review: publish it in the console under Manufacturers > Submissions and review.'
  } elseif ($res.status -eq 'published') {
    Write-Host 'Published. Anyone with this product gets an alert within a few seconds (the worker must be running).'
  }
} catch {
  $msg = $_.ErrorDetails.Message
  Write-Host ''
  Write-Host "Not accepted: $(if ($msg) { $msg } else { $_.Exception.Message })" -ForegroundColor Red
}
