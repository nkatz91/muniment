# Demo: name the leaker in 90 seconds

This directory is a forensics kit, not a mockup. `leaked-report.txt` is a
real marked copy extracted from `traveler.qtb.json` — a signed, watermarked
deliverable bundle minted for a fictional client, `acme-client`.

## Run it

```bash
npm install -g quittary      # node 22+, zero dependencies
cd demo
qtr verify-suspect leaked-report.txt
```

Output (abridged):

```json
{
  "marks_found": [{
    "recipient": { "serial": "5d4bfa1487450f75", "licensee_id": "acme-client" }
  }],
  "similarity_matches": [{
    "file": "work\\quarterly-report.txt",
    "licensee_id": "acme-client",
    "score": 1
  }]
}
```

Two independent forensic channels, both pointing at `acme-client`:

- **Channel A — the invisible mark.** The file carries a zero-width
  watermark encoding a mark id; `state/marks.json` (the seller's delivery
  registry) resolves it to license serial `5d4bfa1487450f75`.
- **Channel B — similarity oracle.** Even with the mark stripped, the file
  scores against every delivered copy in the registry — collusion and
  mark-removal still attribute.

Try it yourself: edit `leaked-report.txt` — change words, delete lines,
swap paragraphs — and re-run. The score degrades; the attribution doesn't.

## The rest of the loop

```bash
qtr init --admin you -p <password>          # seed your project tree
qtr user the-client -p <pw>                 # register a recipient
qtr send out --licensee the-client --content  # mint a signed traveler
# -> out/<name>.qtb.json + signer.pub.pem + receiver instructions

# the receiver (free, Apache-2.0, no license needed):
node qtr-receive.mjs <bundle>.qtb.json <dir> --pin <signer-id> --pubkey signer.pub.pem
node qtr-receive.mjs <bundle>.qtb.json <dir> --pin <signer-id> --pubkey signer.pub.pem --confirm
qtr-verify.mjs <dir>                        # signature + manifest + audit chain
```

`traveler.qtb.json` here is exactly what `qtr send` produced — open it.
Signed manifest, per-recipient grant, marked payloads, audit chain.
