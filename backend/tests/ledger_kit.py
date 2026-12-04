def purchase_entries(client, headers, pay_no):
    response = client.get("/api/ledger/entries", headers=headers)
    assert response.status_code == 200, response.text
    return [entry for entry in response.json() if (entry["payment"] or {}).get("pay_no") == pay_no]


def assert_purchase(client, headers, pay_no, *, biz, paid_fen, refunded_fen=0):
    (entry,) = purchase_entries(client, headers, pay_no)
    assert (entry["source"], entry["kind"], entry["amount_fen"]) == ("payment", "expense", paid_fen)
    payment = entry["payment"]
    assert (payment["biz"], payment["paid_fen"], payment["refunded_fen"], payment["net_fen"]) == (
        biz,
        paid_fen,
        refunded_fen,
        paid_fen - refunded_fen,
    )
    return entry
