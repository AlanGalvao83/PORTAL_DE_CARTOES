# atualizar_dados.ps1
# Script para atualizar os dados dos cartões a partir dos arquivos Excel locais.
# Este script lê as planilhas e gera arquivos JavaScript contendo as constantes em formato JSON.

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $dir) { $dir = Get-Location }

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " INICIALIZANDO EXPORTACAO DE DADOS EXCEL PARA JAVASCRIPT" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Diretorio de trabalho: $dir"

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false

function Export-Sheet-To-JS($fileItem, $varName, $outputFile) {
    if (-not $fileItem) {
        Write-Host "Erro: Arquivo nao encontrado." -ForegroundColor Red
        return
    }
    
    $fileName = $fileItem.Name
    $filePath = $fileItem.FullName
    Write-Host "`nProcessando: $fileName" -ForegroundColor Yellow
    Write-Host "Caminho completo: $filePath"
    $startTime = Get-Date
    
    try {
        $workbook = $excel.Workbooks.Open($filePath)
        $sheet = $workbook.Sheets.Item(1)
        
        # Obter intervalo usado
        $usedRange = $sheet.UsedRange
        $rowsCount = $usedRange.Rows.Count
        $colsCount = $usedRange.Columns.Count
        
        Write-Host "Linhas: $rowsCount, Colunas: $colsCount"
        
        # Ler cabecalhos (Linha 1)
        $headers = @()
        for ($col = 1; $col -le $colsCount; $col++) {
            $headers += $sheet.Cells.Item(1, $col).Text
        }
        
        $dataList = New-Object System.Collections.Generic.List[Object]
        
        # Obter todos os valores de uma so vez (extremamente rapido)
        $values = $usedRange.Value2
        
        # Converter a matriz 2D COM em objetos PowerShell
        for ($r = 2; $r -le $rowsCount; $r++) {
            $obj = [ordered]@{}
            for ($c = 1; $c -le $colsCount; $c++) {
                $header = $headers[$c - 1]
                if (-not $header) { $header = "Coluna_$c" }
                
                $val = $values[$r, $c]
                if ($val -eq $null) {
                    $val = ""
                }
                
                # Se for string, limpa os espacos extras
                if ($val -is [string]) {
                    $val = $val.Trim()
                }
                $obj[$header] = $val
            }
            $dataList.Add([PSCustomObject]$obj)
        }
        
        $workbook.Close($false)
        
        $elapsed = (Get-Date) - $startTime
        Write-Host "Leitura concluida em $($elapsed.TotalSeconds.ToString("F2")) segundos. Serializando para JSON..." -ForegroundColor Green
        
        $json = ConvertTo-Json $dataList -Depth 3
        $jsContent = "const $varName = $json;"
        
        # Gravar com codificacao UTF-8
        [System.IO.File]::WriteAllText($outputFile, $jsContent, [System.Text.Encoding]::UTF8)
        Write-Host "Arquivo salvo com sucesso em: $outputFile" -ForegroundColor Green
    } catch {
        Write-Host "Erro ao processar o arquivo: $($_.Exception.Message)" -ForegroundColor Red
    }
}

try {
    # Filtrar apenas arquivos .xlsx
    $xlsxFiles = Get-ChildItem -Path $dir -Filter "*.xlsx"
    
    $mensalistasFile = $xlsxFiles | Where-Object { $_.Name -like "*MENSALISTAS*" } | Select-Object -First 1
    $debitoFile = $xlsxFiles | Where-Object { $_.Name -notlike "*MENSALISTAS*" } | Select-Object -First 1
    
    if ($mensalistasFile) {
        $outFile = Join-Path $dir "data_mensalistas.js"
        Export-Sheet-To-JS $mensalistasFile "MENSALISTAS_DATA" $outFile
    } else {
        Write-Host "Arquivo de MENSALISTAS (.xlsx) nao encontrado no diretorio." -ForegroundColor Red
    }
    
    if ($debitoFile) {
        $outFile = Join-Path $dir "data_debito.js"
        Export-Sheet-To-JS $debitoFile "DEBITO_DATA" $outFile
    } else {
        Write-Host "Arquivo de DEBITO / PRE-PAGO (.xlsx) nao encontrado no diretorio." -ForegroundColor Red
    }
} catch {
    Write-Host "Erro geral: $_" -ForegroundColor Red
} finally {
    $excel.Quit()
    [System.Runtime.Interopservices.Marshal]::ReleaseComObject($excel) | Out-Null
    [System.GC]::Collect()
    [System.GC]::WaitForPendingFinalizers()
}

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host " EXPORTACAO CONCLUIDA! Pressione qualquer tecla para sair..." -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
