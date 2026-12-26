#![cfg(feature = "owner-package")]
// Exercise the real CLI entry point. The synthetic peer is data and must never run.
use std::{fs, process::Command};
#[test]
fn offline_pair_probe_refuses_missing_mixed_and_partial_peers() {
    let root = std::env::current_exe()
        .unwrap()
        .parent()
        .unwrap()
        .join(format!("probe-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let exe = |name: &str| root.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    let adapter = exe("orbyn-planner-mcp");
    let host = exe("orbyn-planner-desktop");
    fs::copy(env!("CARGO_BIN_EXE_orbyn-planner-mcp"), &adapter).unwrap();
    let probe = || {
        Command::new(&adapter)
            .arg("check-package")
            .current_dir(&root)
            .output()
            .unwrap()
    };
    let missing = probe();
    assert!(!missing.status.success());
    assert!(missing.stdout.is_empty());
    assert_eq!(
        String::from_utf8(missing.stderr).unwrap().trim(),
        "incompatible_package"
    );
    for invalid in ["ORB-PAIR[owner:old]", "ORB-PAIR[owner:"] {
        fs::write(&host, invalid).unwrap();
        assert!(!probe().status.success());
    }
    let contract = planner_bridge::package::CONTRACT;
    fs::write(&host, format!("ORB-PAIR[owner:{contract}]")).unwrap();
    let ok = probe();
    assert!(ok.status.success() && ok.stderr.is_empty());
    let report: serde_json::Value = serde_json::from_slice(&ok.stdout).unwrap();
    assert_eq!(
        report,
        serde_json::json!({"compatible":true,"contract":contract})
    );
    fs::remove_file(host).unwrap();
    fs::remove_file(adapter).unwrap();
    fs::remove_dir(root).unwrap();
}
