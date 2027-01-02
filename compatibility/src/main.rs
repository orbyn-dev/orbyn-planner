//! Standalone, synthetic cross-check against the adjacent Engine and Engineering sources.
mod child;
mod engineering;
#[cfg(planner_connector)]
use engineering::connector as planner;

use jiff::civil::{Date, DateTime};
use orbyn_planner::{Due, Item, Series, order};
use orbyn_sync::{Fields, Stamp, merge};
use serde_json::{Value, json};
use std::process::Command;

fn main() {
    let fixture: Value = serde_json::from_str(include_str!("../records.json")).unwrap();
    let node = Command::new("node")
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../web"))
        .env("TZ", fixture["zone"].as_str().unwrap())
        .args(["--experimental-transform-types", "scripts/parity.mjs"])
        .output()
        .unwrap();
    assert!(
        node.status.success(),
        "{}",
        String::from_utf8_lossy(&node.stderr)
    );
    let ts: Value = serde_json::from_slice(&node.stdout).unwrap();
    check_records(&fixture, &ts);
    check_dates(&fixture, &ts);
    engineering::check();
}

fn check_records(fixture: &Value, ts: &Value) {
    let stamp: Stamp = serde_json::from_value(fixture["stamp"].clone()).unwrap();
    let updated = Stamp {
        counter: stamp.counter + 1,
        ..stamp
    };
    let records = fixture["records"].as_array().unwrap();
    assert_eq!(records.len(), ts["fields"].as_array().unwrap().len());
    for (i, record) in records.iter().enumerate() {
        let mut expected = Fields::default();
        for (name, value) in record[1].as_object().unwrap() {
            expected.set(name, value.clone(), stamp);
        }
        let received: Fields = serde_json::from_value(ts["fields"][i].clone()).unwrap();
        assert_eq!(expected, received);
        let mut patch = Fields::default();
        let field = if received.get("title").is_some() {
            "title"
        } else {
            "name"
        };
        patch.set(field, json!("Edited"), updated);
        expected.set(field, json!("Edited"), updated);
        let merged = merge(&received, &patch);
        assert_eq!(merged, expected);
        assert_eq!(merge(&merged, &received), expected);
    }

    let raw = &records[0][1];
    let ts_fields = serde_json::from_value(ts["fields"][0].clone()).unwrap();
    assert!(Item::from_fields("t", &ts_fields).is_err());
    let mut item = Item::task(
        "t",
        raw["title"].as_str().unwrap(),
        raw["listId"].as_str().unwrap(),
    )
    .unwrap();
    item.status = serde_json::from_value(raw["status"].clone()).unwrap();
    item.priority = serde_json::from_value(raw["priority"].clone()).unwrap();
    item.checklist = serde_json::from_value(raw["checklist"].clone()).unwrap();
    item.due = Some(Due::Date(date(&raw["due"])));
    item.repeat = Some(series(raw));
    let typed = item.to_fields(stamp);
    assert_eq!(Item::from_fields("t", &typed).unwrap(), item);
    assert_eq!(typed.get("list_id"), Some(&raw["listId"]));
    assert_eq!(typed.get("status"), Some(&raw["status"]));
    assert_eq!(
        typed.get("due"),
        Some(&json!({"type":"date", "value":raw["due"]}))
    );
    assert_eq!(typed.get("repeat.skip.2028-03-31"), Some(&json!(true)));
    assert_eq!(typed.get("checklist.a.done"), Some(&json!(true)));
    assert_eq!(
        ts["key"],
        order::key_between(
            Some(&item.checklist[0].order),
            Some(&item.checklist[1].order)
        )
        .unwrap()
    );
    for absent in [
        "checklist",
        "checklist.a.extension",
        "sectionId",
        "projectId",
        "reminder",
        "overrideOf",
        "extension",
    ] {
        assert!(typed.get(absent).is_none());
    }
    let mut edited = item.clone();
    edited.checklist[0].done = false;
    let delta = edited.changed_fields(&item, updated);
    assert_eq!(delta.0.len(), 1);
    assert_eq!(delta.get("checklist.a.done"), Some(&json!(false)));
    println!(
        "{} records agree on raw stamped fields and merge. Typed Item is incompatible with the web record.",
        records.len()
    );
}

fn date(v: &Value) -> Date {
    v.as_str().unwrap().parse().unwrap()
}

fn series(raw: &Value) -> Series {
    let mut series: Series = serde_json::from_value(raw["repeat"].clone()).unwrap();
    for (field, value) in raw.as_object().unwrap() {
        if let Some(day) = field.strip_prefix("repeat.skip.")
            && value == true
        {
            series.skip(day.parse().unwrap()).unwrap();
        }
    }
    series
}

fn check_dates(fixture: &Value, ts: &Value) {
    for (i, record) in [0, 5].into_iter().enumerate() {
        let mut rule = series(&fixture["records"][record][1]);
        let days = rule.occurrences(rule.start, "2029-01-01".parse().unwrap());
        assert_eq!(ts["series"][i]["days"], json!(days));
        let next = rule.split_at(date(&fixture["split"][i])).unwrap();
        assert_eq!(ts["series"][i]["split"], json!([rule, next]));
    }
    let zone = fixture["zone"].as_str().unwrap();
    let millis = |wall: DateTime| wall.in_tz(zone).unwrap().timestamp().as_millisecond();
    for (i, wall) in fixture["walls"].as_array().unwrap().iter().enumerate() {
        assert_eq!(
            ts["instants"][i],
            millis(wall.as_str().unwrap().parse().unwrap())
        );
    }
    let due = date(&fixture["records"][0][1]["due"]);
    let previous = "2028-03-12".parse::<Date>().unwrap().yesterday().unwrap();
    assert_eq!(
        ts["reminders"],
        json!([millis(due.at(9, 0, 0, 0)), millis(previous.at(9, 0, 0, 0))])
    );
    let floating = Due::At(
        fixture["records"][1][1]["due"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap(),
    );
    assert_eq!(floating.date(), date(&json!("2028-04-01")));
    println!(
        "Monthly and daily occurrence/split, date-only, floating and DST gap/fold checks passed."
    );
}
