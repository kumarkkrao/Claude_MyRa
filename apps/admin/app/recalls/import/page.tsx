'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/useApi';

interface Report {
  dry_run: boolean;
  rows: number;
  recalls: { line: number; reference: string; title: string; products: number; outcome: string }[];
  errors: { line: number; message: string }[];
}

const EXAMPLE = `Recall number,Title,Hazard,Remedy,Severity,Countries,Category,Published,Brand,Name,UPC,Lots,Best before
CW-2026-001,Crunchwell granola recalled for undeclared peanuts,Contains peanuts,Return for a refund,Class I,US,food.packaged,2026-12-23,Crunchwell,Honey Oat Granola 16 oz,036000291452,"L2401, L2405-L2410",2027-01-01 to 2027-03-31
CW-2026-001,Crunchwell granola recalled for undeclared peanuts,Contains peanuts,Return for a refund,Class I,US,food.packaged,2026-12-23,Crunchwell,Honey Oat Granola 32 oz,036000291469,all,`;

/**
 * Recalls MERA's sources do not bring in (a manufacturer's spreadsheet, a store notice). One row per
 * affected product; rows with the same recall number make one recall. Saved recalls are matched and
 * alerted at once, like any other.
 */
export default function ImportRecalls() {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setReport(
        await api<Report>('POST', '/v1/admin/recalls/import', { csv, dry_run: dryRun, file_name: fileName }),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h2>Import recalls (CSV)</h2>
      <p className="muted">
        Required columns: <code>Recall number</code>, <code>Title</code>, and for each product a{' '}
        <code>Brand</code>, <code>Name</code> or barcode. Optional: <code>Hazard, Remedy, Severity</code>{' '}
        (High, Medium, Low or Class I–III), <code>Countries</code> (default US),{' '}
        <code>Category, Published, URL, UPC, EAN, GTIN, Model, NDC, SKU, Lots</code> (lists and ranges, or
        &quot;all&quot;), <code>Serials, Best before, Expiry, Sold, Manufactured</code> (a date or &quot;from
        to to&quot;). Importing a recall number again updates it.
      </p>
      <div className="row" style={{ marginBottom: 8 }}>
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setFileName(f.name);
            setCsv(await f.text());
            setReport(null);
          }}
        />
        <button onClick={() => (setCsv(EXAMPLE), setReport(null))}>Use an example</button>
      </div>
      <textarea
        rows={10}
        style={{ width: '100%', fontFamily: 'monospace' }}
        value={csv}
        onChange={(e) => (setCsv(e.target.value), setReport(null))}
        placeholder="Paste CSV here or choose a file"
      />
      <div className="row" style={{ margin: '8px 0' }}>
        <button disabled={!csv || busy} onClick={() => void run(true)}>
          Check (dry run)
        </button>
        <button
          disabled={!csv || busy || !report?.dry_run || report.errors.length > 0}
          onClick={() => void run(false)}
        >
          Import and alert
        </button>
        <span className="muted">Import is enabled after a dry run with no errors.</span>
      </div>
      {error && <p className="error">{error}</p>}
      {report && (
        <div className="card">
          <p>
            <b>{report.dry_run ? 'Dry run (nothing saved)' : 'Imported'}:</b> {report.rows} rows ·{' '}
            {report.recalls.length} recalls · {report.errors.length} errors
          </p>
          {report.errors.map((e, i) => (
            <p key={i} className="error">
              Line {e.line}: {e.message}
            </p>
          ))}
          <table>
            <thead>
              <tr>
                <th>Line</th>
                <th>Recall</th>
                <th>Products</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {report.recalls.map((r) => (
                <tr key={r.reference}>
                  <td>{r.line}</td>
                  <td>
                    <b>{r.reference}</b> {r.title}
                  </td>
                  <td>{r.products}</td>
                  <td>
                    <span className="pill">{r.outcome.replace('_', ' ')}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
