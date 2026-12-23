'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/useApi';

interface Report {
  dry_run: boolean;
  rows: number;
  created: number;
  matched: number;
  errors: { line: number; message: string }[];
  results: { line: number; outcome: string; product_id?: string; label?: string; message?: string }[];
}

const EXAMPLE = `category,brand,name,manufacturer,upc,model
food.packaged,Crunchwell,Honey Oat Granola 16 oz,Crunchwell Foods,036000291452,
appliances,Kelvo,"Stand Mixer, 5 qt",Kelvo Inc.,,KSM-150`;

/** Bulk-add products to the catalogue. Always check first: the dry run shows exactly what would happen. */
export default function Import() {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [quality, setQuality] = useState('verified');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setReport(
        await api<Report>('POST', '/v1/admin/catalog/import', {
          csv,
          dry_run: dryRun,
          data_quality: quality,
          file_name: fileName,
        }),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h2>Import products (CSV)</h2>
      <p className="muted">
        Columns (first row): <code>category</code> (a category key such as food.packaged) and{' '}
        <code>name</code> are required; <code>brand, manufacturer, upc, ean, gtin, model, ndc, sku</code> are
        optional. A row whose barcode or model number is already in the catalogue adds what is new to that
        product; otherwise a product is created. Barcodes must pass their check digit. Likely duplicates go to
        the <Link href="/catalog/duplicates">duplicate queue</Link>.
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
        <button onClick={() => setCsv(EXAMPLE)}>Use an example</button>
        <span>Data quality of new products:</span>
        <select value={quality} onChange={(e) => setQuality(e.target.value)}>
          <option>verified</option>
          <option>external_source</option>
          <option>user_submitted</option>
        </select>
      </div>
      <textarea
        rows={10}
        style={{ width: '100%', fontFamily: 'monospace' }}
        value={csv}
        onChange={(e) => {
          setCsv(e.target.value);
          setReport(null);
        }}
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
          Import
        </button>
        <span className="muted">Import is enabled after a dry run with no errors.</span>
      </div>
      {error && <p className="error">{error}</p>}
      {report && (
        <div className="card">
          <p>
            <b>{report.dry_run ? 'Dry run (nothing saved)' : 'Imported'}:</b> {report.rows} rows ·{' '}
            {report.created} new products · {report.matched} already known · {report.errors.length} errors
          </p>
          <table>
            <thead>
              <tr>
                <th>Line</th>
                <th>Outcome</th>
                <th>Product</th>
              </tr>
            </thead>
            <tbody>
              {report.results.map((r) => (
                <tr key={r.line}>
                  <td>{r.line}</td>
                  <td>
                    <span className={`pill ${r.outcome === 'error' ? 'level-exact' : ''}`}>{r.outcome}</span>
                  </td>
                  <td>
                    {r.outcome === 'error' ? (
                      <span className="error">{r.message}</span>
                    ) : !report.dry_run && r.product_id ? (
                      <Link href={`/catalog?id=${r.product_id}`}>{r.label}</Link>
                    ) : (
                      r.label
                    )}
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
