fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let ver = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "1.5.0".into());
        let mut res = winres::WindowsResource::new();
        res.set_icon("../../assets/icon.ico");
        res.set("ProductName", "CraftSphere");
        res.set("FileDescription", "CraftSphere Studio Setup / Uninstaller");
        res.set("CompanyName", "CraftSphere Team");
        res.set("FileVersion", &ver);
        res.set("ProductVersion", &ver);
        res.set("InternalName", "CraftSphere");
        res.set("LegalCopyright", "Copyright (c) CraftSphere Team");
        res.compile().expect("Failed to compile Windows resource");
    }
}
