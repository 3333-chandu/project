def _upload(client, data: bytes, filename: str = "doc.pdf", content_type: str = "application/pdf"):
    return client.post("/api/documents", files={"file": (filename, data, content_type)})


def test_health(client):
    assert client.get("/api/health").json()["status"] == "ok"


def test_upload_extract_and_fetch(client, pdf_factory):
    res = _upload(client, pdf_factory([["Hello world."], ["Second page."]]), "report.pdf")
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["filename"] == "report.pdf"
    assert body["page_count"] == 2
    assert body["content"]["pages"][0]["blocks"][0]["text"] == "Hello world."

    doc_id = body["id"]
    fetched = client.get(f"/api/documents/{doc_id}").json()
    assert fetched["content"] == body["content"]

    listing = client.get("/api/documents").json()
    assert [d["id"] for d in listing] == [doc_id]
    assert "content" not in listing[0]


def test_original_file_is_preserved_byte_for_byte(client, pdf_factory):
    data = pdf_factory([["Keep me exactly."]])
    doc_id = _upload(client, data).json()["id"]
    res = client.get(f"/api/documents/{doc_id}/file")
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert res.content == data


def test_filename_path_is_stripped(client, pdf_factory):
    res = _upload(client, pdf_factory([["x"]]), "../../evil/../name.pdf")
    assert res.status_code == 201
    assert res.json()["filename"] == "name.pdf"


def test_rejects_unsupported_extension(client):
    res = _upload(client, b"hello", "notes.txt", "text/plain")
    assert res.status_code == 415
    assert "Unsupported file type" in res.json()["detail"]


def test_rejects_non_pdf_bytes_with_pdf_extension(client):
    res = _upload(client, b"PK\x03\x04 not a pdf", "fake.pdf")
    assert res.status_code == 415


def test_rejects_empty_file(client):
    assert _upload(client, b"").status_code == 400


def test_rejects_oversized_file(client):
    # settings fixture caps uploads at 1 MB
    res = _upload(client, b"%PDF-" + b"0" * (1024 * 1024 + 10))
    assert res.status_code == 413


def test_rejects_corrupt_pdf(client):
    res = _upload(client, b"%PDF-1.7 garbage")
    assert res.status_code == 422


def test_rejects_too_many_pages(client, pdf_factory):
    res = _upload(client, pdf_factory([["p"]] * 6))  # limit is 5 in tests
    assert res.status_code == 422
    assert "limit is 5" in res.json()["detail"]


def test_rejects_encrypted_pdf(client, pdf_factory):
    res = _upload(client, pdf_factory([["s"]], password="pw"))
    assert res.status_code == 422


def test_missing_and_malformed_ids_return_404(client):
    assert client.get("/api/documents/" + "0" * 32).status_code == 404
    assert client.get("/api/documents/..%2F..%2Fetc").status_code == 404
    assert client.get("/api/documents/not-an-id/file").status_code == 404


def test_delete(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["bye"]])).json()["id"]
    assert client.delete(f"/api/documents/{doc_id}").status_code == 204
    assert client.get(f"/api/documents/{doc_id}").status_code == 404
    assert client.delete(f"/api/documents/{doc_id}").status_code == 404


def test_documents_stored_before_milestone_2_still_load(client, settings, pdf_factory):
    """Older content.json files lack 'outline' and block 'role'; defaults must fill them in."""
    import json

    doc_id = _upload(client, pdf_factory([["legacy"]])).json()["id"]
    path = settings.data_dir / "documents" / doc_id / "content.json"
    legacy = json.loads(path.read_text(encoding="utf-8"))
    legacy.pop("outline")
    for page in legacy["pages"]:
        for block in page["blocks"]:
            block.pop("role")
            block.pop("font_size")
    path.write_text(json.dumps(legacy), encoding="utf-8")

    body = client.get(f"/api/documents/{doc_id}").json()
    assert body["content"]["outline"] == []
    assert body["content"]["pages"][0]["blocks"][0]["role"] == "paragraph"
