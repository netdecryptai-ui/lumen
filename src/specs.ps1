$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

function Format-Date($value) {
    if ($null -eq $value) { return $null }
    try { return ([datetime]$value).ToString('yyyy-MM-dd') } catch { return [string]$value }
}
function Clean-Text($value) {
    if ($null -eq $value) { return $null }
    return ([string]$value).Trim()
}

$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$bios = Get-CimInstance Win32_BIOS
$board = Get-CimInstance Win32_BaseBoard

$cpus = @(Get-CimInstance Win32_Processor | ForEach-Object {
    [pscustomobject]@{
        name = Clean-Text $_.Name
        manufacturer = Clean-Text $_.Manufacturer
        cores = [int]$_.NumberOfCores
        threads = [int]$_.NumberOfLogicalProcessors
        max_clock_mhz = [int]$_.MaxClockSpeed
        current_clock_mhz = [int]$_.CurrentClockSpeed
        l2_kb = [int]$_.L2CacheSize
        l3_kb = [int]$_.L3CacheSize
        socket = Clean-Text $_.SocketDesignation
        virtualization = [bool]$_.VirtualizationFirmwareEnabled
    }
})

$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
    [pscustomobject]@{
        name = Clean-Text $_.Name
        vram_bytes = [int64]$_.AdapterRAM
        driver = Clean-Text $_.DriverVersion
        driver_date = Format-Date $_.DriverDate
        width = [int]$_.CurrentHorizontalResolution
        height = [int]$_.CurrentVerticalResolution
        refresh = [int]$_.CurrentRefreshRate
        video_processor = Clean-Text $_.VideoProcessor
    }
})

$memory = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
    $configured = [int]$_.ConfiguredClockSpeed
    $speed = [int]$_.Speed
    [pscustomobject]@{
        manufacturer = Clean-Text $_.Manufacturer
        capacity = [int64]$_.Capacity
        speed = $speed
        configured_speed = $configured
        form_factor = [int]$_.FormFactor
        locator = Clean-Text $_.DeviceLocator
        part_number = Clean-Text $_.PartNumber
        smbios_type = [int]$_.SMBIOSMemoryType
    }
})

$disks = @(Get-CimInstance Win32_DiskDrive | ForEach-Object {
    [pscustomobject]@{
        model = Clean-Text $_.Model
        size = [int64]$_.Size
        interface_type = Clean-Text $_.InterfaceType
        media_type = Clean-Text $_.MediaType
        firmware = Clean-Text $_.FirmwareRevision
        status = Clean-Text $_.Status
        partitions = [int]$_.Partitions
    }
})

$volumes = @(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 -or $_.DriveType -eq 2 } | ForEach-Object {
    [pscustomobject]@{
        letter = Clean-Text $_.DeviceID
        label = Clean-Text $_.VolumeName
        fs = Clean-Text $_.FileSystem
        total = [int64]$_.Size
        free = [int64]$_.FreeSpace
        drive_type = [int]$_.DriveType
    }
})

$network = @(Get-CimInstance Win32_NetworkAdapter | Where-Object { $_.PhysicalAdapter -eq $true } | ForEach-Object {
    $name = $_.NetConnectionID
    if ([string]::IsNullOrWhiteSpace($name)) { $name = $_.Name }
    [pscustomobject]@{
        name = Clean-Text $name
        description = Clean-Text $_.Name
        mac = Clean-Text $_.MACAddress
        speed_bps = [int64]$_.Speed
        connected = ($_.NetConnectionStatus -eq 2)
        enabled = [bool]$_.NetEnabled
    }
})

$audio = @(Get-CimInstance Win32_SoundDevice | ForEach-Object {
    [pscustomobject]@{
        name = Clean-Text $_.Name
        manufacturer = Clean-Text $_.Manufacturer
        status = Clean-Text $_.Status
    }
})

$monitors = @(Get-CimInstance Win32_DesktopMonitor | ForEach-Object {
    [pscustomobject]@{
        name = Clean-Text $_.Name
        manufacturer = Clean-Text $_.Manufacturer
        width = [int]$_.ScreenWidth
        height = [int]$_.ScreenHeight
    }
})

$battery = $null
$batt = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($null -ne $batt) {
    $design = $null
    $full = $null
    $cycles = $null
    try {
        $bsd = Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData | Select-Object -First 1
        if ($null -ne $bsd) { $design = [int]$bsd.DesignedCapacity }
        $bfc = Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1
        if ($null -ne $bfc) { $full = [int]$bfc.FullChargedCapacity }
        $bcc = Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount | Select-Object -First 1
        if ($null -ne $bcc) { $cycles = [int]$bcc.CycleCount }
    } catch {}
    $health = $null
    if ($design -and $design -gt 0 -and $full -and $full -gt 0) {
        $health = [math]::Round(($full / $design) * 100)
    }
    $battery = [pscustomobject]@{
        name = Clean-Text $batt.Name
        status = [int]$batt.BatteryStatus
        percent = [int]$batt.EstimatedChargeRemaining
        design_capacity = $design
        full_capacity = $full
        health_percent = $health
        cycle_count = $cycles
    }
}

$result = [pscustomobject]@{
    generated_at = (Get-Date).ToString('o')
    os = [pscustomobject]@{
        caption = Clean-Text $os.Caption
        version = Clean-Text $os.Version
        build = Clean-Text $os.BuildNumber
        architecture = Clean-Text $os.OSArchitecture
        install_date = Format-Date $os.InstallDate
        registered_user = Clean-Text $os.RegisteredUser
        system_drive = Clean-Text $os.SystemDrive
        windows_dir = Clean-Text $os.WindowsDirectory
        locale = [int]$os.OSLanguage
    }
    computer = [pscustomobject]@{
        name = Clean-Text $cs.Name
        manufacturer = Clean-Text $cs.Manufacturer
        model = Clean-Text $cs.Model
        domain = Clean-Text $cs.Domain
        part_of_domain = [bool]$cs.PartOfDomain
        total_memory = [int64]$cs.TotalPhysicalMemory
        system_type = Clean-Text $(if ($cs.PCSystemType -eq 1) { 'Desktop' } elseif ($cs.PCSystemType -eq 2) { 'Laptop' } else { 'PC' })
    }
    bios = [pscustomobject]@{
        manufacturer = Clean-Text $bios.Manufacturer
        version = Clean-Text $bios.SMBIOSBIOSVersion
        date = Format-Date $bios.ReleaseDate
    }
    board = [pscustomobject]@{
        manufacturer = Clean-Text $board.Manufacturer
        product = Clean-Text $board.Product
        version = Clean-Text $board.Version
    }
    cpus = @($cpus)
    memory_modules = @($memory)
    gpus = @($gpus)
    physical_disks = @($disks)
    volumes = @($volumes)
    network = @($network)
    audio = @($audio)
    monitors = @($monitors)
    battery = $battery
}

$result | ConvertTo-Json -Depth 6 -Compress
