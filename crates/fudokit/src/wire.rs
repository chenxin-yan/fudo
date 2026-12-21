use crate::Result;
use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::fmt;

// The ordinary serde_json::Value reader silently discards duplicate object members.
// Inspect every key, including keys nested inside an otherwise opaque payload.
struct Strict(Value);

impl<'de> Deserialize<'de> for Strict {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        deserializer.deserialize_any(Json)
    }
}

struct Json;
const MAX_SAFE: u64 = (1 << 53) - 1;

fn text<E: de::Error>(s: &str) -> std::result::Result<(), E> {
    if s.chars().any(|c| {
        let code = c as u32;
        (0xfdd0..=0xfdef).contains(&code) || code & 0xffff >= 0xfffe
    }) {
        return Err(E::custom("Unicode noncharacter"));
    }
    Ok(())
}

impl<'de> Visitor<'de> for Json {
    type Value = Strict;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("v1 JSON with safe integer numbers")
    }
    fn visit_bool<E: de::Error>(self, v: bool) -> std::result::Result<Strict, E> {
        Ok(Strict(v.into()))
    }
    fn visit_unit<E: de::Error>(self) -> std::result::Result<Strict, E> {
        Ok(Strict(Value::Null))
    }
    fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Strict, E> {
        text(v)?;
        Ok(Strict(v.into()))
    }
    fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Strict, E> {
        if v.unsigned_abs() > MAX_SAFE {
            return Err(E::custom("unsafe integer"));
        }
        Ok(Strict(v.into()))
    }
    fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Strict, E> {
        if v > MAX_SAFE {
            return Err(E::custom("unsafe integer"));
        }
        Ok(Strict(v.into()))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> std::result::Result<Strict, A::Error> {
        let mut items = Vec::new();
        while let Some(Strict(value)) = seq.next_element()? {
            items.push(value);
        }
        Ok(Strict(Value::Array(items)))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Strict, A::Error> {
        let mut fields = Map::new();
        while let Some(name) = map.next_key::<String>()? {
            text(&name)?;
            if fields.contains_key(&name) {
                return Err(de::Error::custom("duplicate object member"));
            }
            fields.insert(name, map.next_value::<Strict>()?.0);
        }
        Ok(Strict(Value::Object(fields)))
    }
}

pub(crate) fn parse(bytes: &[u8]) -> Result<Value> {
    Ok(serde_json::from_slice::<Strict>(bytes)?.0)
}

pub(crate) fn digest(value: &Value) -> Result<String> {
    let bytes = serde_json_canonicalizer::to_vec(value)?;
    use std::fmt::Write;
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(hex, "{byte:02x}")?;
    }
    Ok(hex)
}

pub(crate) fn object<'a>(value: &'a Value, keys: &[&str]) -> Result<&'a Map<String, Value>> {
    let fields = value.as_object().ok_or("expected a JSON object")?;
    if fields.len() != keys.len() || !keys.iter().all(|key| fields.contains_key(*key)) {
        return Err("unexpected or missing wire fields".into());
    }
    Ok(fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_lossy_data() {
        for input in [
            r#"{"x":[{"id":"42","\u0069d":"43"}]}"#,
            "9007199254740992",
            "-9007199254740992",
            "1.5",
            "1e5",
            r#""\ud800""#,
            r#""\uffff""#,
            r#"{"\ufdd0":1}"#,
            "false true",
        ] {
            assert!(parse(input.as_bytes()).is_err(), "{input}");
        }
        assert!(parse(&[0xff]).is_err());
    }

    #[test]
    fn hash_uses_utf16_order_for_keys() {
        let value = parse(r#"{"":"b","💳":"a"}"#.as_bytes()).unwrap();
        assert_eq!(
            digest(&value).unwrap(),
            "6a1bd660fc59f38e451afcf87ddb7bbcb6baacc7881dfa7d1cac9bcf11f8814c"
        );
    }
}
