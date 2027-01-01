{
  # CLI digital forensics toolkit for disk images and memory dumps. It is
  # analysis-only and runs unprivileged on image files, so it lives in the user
  # profile rather than environment.systemPackages: nothing here touches this
  # machine's own disks, and volatility3 symbol tables are downloaded at runtime.
  pkgs,
  ...
}:

{
  home.packages = with pkgs; [
    # Read E01/Expert Witness images (ewfinfo, ewfexport).
    libewf

    sleuthkit
    testdisk

    # Offline SAM/SYSTEM hive editing and password hash listing.
    chntpw
    # Registry hive parsing (RegRipper plugins).
    regripper
    # Recycle Bin ($I/$R) metadata parsing.
    rifiuti
    # Outlook PST/OST email storage analysis.
    pff-tool

    # Firmware/file carving and embedded signature scanning.
    # Drop the override once nixpkgs sets dontCheckPythonMetadata on that package.
    (binwalk.override {
      uefi-firmware-parser = uefi-firmware-parser.overrideAttrs (_: {
        dontCheckPythonMetadata = true;
      });
    })
    # Header/footer based file carving.
    foremost
    scalpel
    # Metadata extraction for images, documents and media.
    exiftool
    # Known-file hashing (md5deep/hashdeep) and fuzzy hashing (ssdeep).
    hashdeep
    ssdeep
    # Bulk data extraction: features, strings, emails, network artefacts.
    bulk_extractor
    # Signature matching for files and memory dumps.
    yara

    wireshark

    # Volatility 3 framework (windows/linux/mac plugins).
    volatility3
  ];
}
