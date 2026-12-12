$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]

function Await-WinRT($WinRtTask, $ResultType) {
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
  })[0].MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

function Await-WinRTAction($WinRtTask) {
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
  })[0]
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
}

function Read-ArtworkBase64($MediaProps) {
  try {
    if ($null -eq $MediaProps.Thumbnail) { return "" }
    $stream = Await-WinRT ($MediaProps.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $size = [int]$stream.Size
    if ($size -le 0 -or $size -gt 6291456) { return "" }
    $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
    $loadOp = $reader.LoadAsync([uint32]$size)
    $null = Await-WinRT $loadOp ([uint32])
    $bytes = New-Object byte[] $size
    $reader.ReadBytes($bytes)
    $reader.Dispose()
    $stream.Dispose()
    return "data:image/jpeg;base64," + [Convert]::ToBase64String($bytes)
  } catch {
    return ""
  }
}

$manager = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$lastThumbKey = ""
$lastThumbData = ""

# Pick the session that best represents "what the user is actually playing right now".
# This fixes Windows reporting a paused/non-music tab as the "current" session while
# a real player (Spotify, browser music tab, VLC, Apple Music, ...) is playing.
function Select-BestSession {
  $sessions = @($manager.GetSessions())
  if ($sessions.Count -eq 0) { return $null }

  $best = $null
  $bestScore = [double]::NegativeInfinity
  $bestProps = $null

  foreach ($s in $sessions) {
    try {
      $props = Await-WinRT ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $title = [string]$props.Title
      if ([string]::IsNullOrWhiteSpace($title)) { continue }

      $playback = $s.GetPlaybackInfo()
      $timeline = $s.GetTimelineProperties()
      $duration = [Math]::Max(0, $timeline.EndTime.TotalSeconds - $timeline.StartTime.TotalSeconds)
      $artist = [string]$props.Artist

      $score = 0.0
      if ($playback.PlaybackStatus -eq [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing) {
        $score += 100
      } else {
        $score += 10
      }
      if (-not [string]::IsNullOrWhiteSpace($artist)) { $score += 30 }
      if ($duration -ge 30) { $score += 25 }
      elseif ($duration -gt 0 -and $duration -le 15) { $score -= 55 }   # ads / short clips
      if ($duration -le 0) { $score -= 10 }
      # Prefer whichever session most recently reported a timeline update.
      if ($timeline.LastUpdatedTime.Year -gt 2000) {
        $ageSec = ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds
        if ($ageSec -ge 0 -and $ageSec -lt 5) { $score += 15 }
        elseif ($ageSec -ge 30) { $score -= 10 }
      }

      if ($score -gt $bestScore) {
        $bestScore = $score
        $best = $s
        $bestProps = $props
      }
    } catch {
      continue
    }
  }

  if ($null -eq $best) { return $null }
  return @{ Session = $best; Props = $bestProps }
}

# Handle optional command mode: win_smtc.ps1 toggle|next|previous
# Commands must target the same session the overlay is showing (the actively
# playing one), not whatever Windows reports as "current" (often a stale tab).
if ($args.Count -ge 1 -and $args[0] -in @("toggle", "next", "previous")) {
  $pickedCmd = Select-BestSession
  if ($null -ne $pickedCmd) {
    $session = $pickedCmd.Session
    if ($args[0] -eq "toggle") { $null = Await-WinRT ($session.TryTogglePlayPauseAsync()) ([bool]) }
    elseif ($args[0] -eq "next") { $null = Await-WinRT ($session.TrySkipNextAsync()) ([bool]) }
    elseif ($args[0] -eq "previous") { $null = Await-WinRT ($session.TrySkipPreviousAsync()) ([bool]) }
  }
  exit 0
}

while ($true) {
  try {
    $picked = Select-BestSession
    if ($null -eq $picked) {
      Write-Output '{"playing":false,"title":"","artist":"","album":"","duration":0,"elapsed":0,"appId":"","artworkUrl":""}'
      $lastThumbKey = ""
      $lastThumbData = ""
    } else {
      $session = $picked.Session
      $props = $picked.Props
      $playback = $session.GetPlaybackInfo()
      $timeline = $session.GetTimelineProperties()

      $playing = ($playback.PlaybackStatus -eq [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing)
      $duration = [Math]::Max(0, $timeline.EndTime.TotalSeconds - $timeline.StartTime.TotalSeconds)
      $rawPos = [Math]::Max(0, $timeline.Position.TotalSeconds - $timeline.StartTime.TotalSeconds)
      if ($playing -and $timeline.LastUpdatedTime.Year -gt 2000) {
        # Some players (browsers in background tabs) stop pushing timeline updates.
        # Compensate with the age of the last update so position never freezes.
        $drift = ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds
        if ($drift -gt 0) {
          if ($drift -gt 3600) { $drift = 3600 }
          $rawPos += $drift
        }
      }
      if ($duration -gt 0 -and $rawPos -gt $duration) { $rawPos = $duration }

      $thumbKey = "$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"
      if ($thumbKey -ne $lastThumbKey) {
        $lastThumbKey = $thumbKey
        $lastThumbData = Read-ArtworkBase64 $props
      }

      $payload = @{
        playing = $playing
        title = [string]$props.Title
        artist = [string]$props.Artist
        album = [string]$props.AlbumTitle
        duration = [Math]::Round($duration, 2)
        elapsed = [Math]::Round($rawPos, 3)
        appId = [string]$session.SourceAppUserModelId
        artworkUrl = $lastThumbData
      } | ConvertTo-Json -Compress
      Write-Output $payload
    }
  } catch {
    Write-Output '{"playing":false,"title":"","artist":"","album":"","duration":0,"elapsed":0,"appId":"","artworkUrl":""}'
  }
  Start-Sleep -Milliseconds 250
}
