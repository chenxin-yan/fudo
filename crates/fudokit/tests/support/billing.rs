use rusqlite::{Connection, OptionalExtension, Result};

// Application code. The two implementations differ only in the transaction boundary.
pub fn pay(db: &Connection, id: i64) -> Result<String> {
    if let Some(receipt) = db
        .query_row("SELECT receipt FROM receipts WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .optional()?
    {
        return Ok(receipt);
    }
    db.execute("INSERT INTO ledger VALUES (?1)", [id])?;
    db.query_row(
        "INSERT INTO receipts VALUES (?1, lower(hex(randomblob(16)))) RETURNING receipt",
        [id],
        |row| row.get(0),
    )
}

pub fn transactional(db: &mut Connection, id: i64) -> Result<String> {
    let tx = db.transaction()?;
    let receipt = pay(&tx, id)?;
    tx.commit()?;
    Ok(receipt)
}
