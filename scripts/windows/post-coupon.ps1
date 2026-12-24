<#
  Post a coupon to MERA the way a manufacturer's system would: with its API key.

  Usage, from the claude_myra folder in PowerShell (while start.ps1 is running):
    .\scripts\windows\post-coupon.ps1 -Brand Testco -Upc 036000291483 -Offer '$1.00 off' -Title 'Testco granola, $1 off'

  Optional: -Ref ABC-1 (your coupon number; the same number again updates it),
            -Code 5012345678900 -Format ean13 (what the till scans; formats: qr, code128, ean13, upca,
            datamatrix, gs1_128, databar), -Promo SAVE1 (code for online shops),
            -Recall TESTCO-2412 (only for the people that recall affects: a replacement coupon),
            -Email someone@example.com (only for that person; sent as a SHA-256 hash, never in the clear),
            -Days 30 (how long it runs), -Withdraw (withdraw the coupon -Ref instead of posting),
            -Api http://localhost:8787
  The key needs the coupons:write scope. Keys made before 2026-12-24 do not have it: make a new one in the
  admin console (Manufacturers > Organisations > your organisation > New sandbox key) and save it in
  local-settings.ps1 as:  $env:MERA_TEST_KEY = 'mera_pk_sb...'
#>
param(
  [string]$Key,
  [string]$Brand,
  [string]$Upc,
  [string]$Offer = '$1.00 off',
  [string]$Title,
  [string]$Ref = ('COUPON-' + (Get-Date -Format 'yyyyMMdd-HHmmss')),
  [string]$Code = '5012345678900',
  [string]$Format = 'ean13',
  [string]$Promo,
  [string]$Recall,
  [string]$Email,
  [int]$Days = 30,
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
    $res = Invoke-RestMethod -Method Post -Uri "$Api/v1/partner/coupons/$Ref/withdraw" -Headers $headers
  } else {
    if (-not $Brand) { throw 'Give -Brand (and -Upc for one product; without it the coupon covers the whole brand).' }
    $audience = @{ type = 'all' }
    if ($Recall) { $audience = @{ type = 'recall'; recallReference = $Recall } }
    if ($Email) {
      $sha = [System.Security.Cryptography.SHA256]::Create()
      $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Email.Trim().ToLower()))
      $hash = -join ($bytes | ForEach-Object { $_.ToString('x2') })
      $audience = @{ type = 'emails'; emailSha256 = @($hash) }
    }
    $body = @{
      sourceReference = $Ref
      title = $(if ($Title) { $Title } else { "$Brand coupon (test)" })
      offer = $Offer
      brand = $Brand
      products = $(if ($Upc) { @(@{ type = 'UPC'; value = $Upc }) } else { @() })
      code = $Code
      codeFormat = $Format
      promoCode = $(if ($Promo) { $Promo } else { $null })
      expiresAt = (Get-Date).AddDays($Days).ToString('yyyy-MM-dd')
      audience = $audience
      terms = 'Test coupon. One per purchase.'
    } | ConvertTo-Json -Depth 6
    $res = Invoke-RestMethod -Method Post -Uri "$Api/v1/partner/coupons" -Headers $headers -ContentType 'application/json' -Body $body
  }
  Write-Host ''
  Write-Host "Coupon $Ref : $($res.status)" -ForegroundColor Green
  if ($res.status -eq 'published') {
    Write-Host 'Published. It shows on the product page (Coupons) and in the menu under My coupons.'
  }
} catch {
  $msg = $_.ErrorDetails.Message
  Write-Host ''
  Write-Host "Not accepted: $(if ($msg) { $msg } else { $_.Exception.Message })" -ForegroundColor Red
}
