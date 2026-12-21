# Speaks each line of a JSON file ([{id,text}]) to <OutDir>/<id>.wav with an installed Windows voice (offline).
param([string]$Lines,[string]$OutDir,[string]$VoiceName='Microsoft Heera',[double]$Rate=1.0)
New-Item -ItemType Directory -Force $OutDir | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Op($op,$type){ $task=$asTask.MakeGenericMethod($type).Invoke($null,@($op)); $task.Wait(); $task.Result }
$synth=New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$synth.Voice=[Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object DisplayName -eq $VoiceName | Select-Object -First 1
$synth.Options.SpeakingRate=$Rate
foreach($line in (Get-Content -Raw -Encoding UTF8 $Lines | ConvertFrom-Json)){
  $stream=Wait-Op ($synth.SynthesizeTextToStreamAsync($line.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $reader=New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  Wait-Op ($reader.LoadAsync([uint32]$stream.Size)) ([uint32]) | Out-Null
  $bytes=New-Object byte[] $stream.Size; $reader.ReadBytes($bytes)
  [IO.File]::WriteAllBytes((Join-Path $OutDir ($line.id + '.wav')),$bytes)
}
