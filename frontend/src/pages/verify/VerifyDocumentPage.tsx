import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, XCircle, AlertTriangle, Loader2, ShieldCheck } from 'lucide-react';

/**
 * Public page a document's QR code opens (backend modules/verify). No login:
 * whoever scans — another school receiving a TC, an employer, an exam-centre
 * invigilator — has no Vidyaverse account. Shows the issuing institution's
 * current record, so an edited printout or a cancelled document is exposed.
 */

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

interface VerifiedDocument {
    type: string;
    number: string | null;
    title: string;
    holder: { name: string; photoUrl?: string | null };
    institution: { name: string };
    issuedOn: string | null;
    status: string;
    details: Record<string, string | number | null>;
}

type Outcome =
    | { valid: true; document: VerifiedDocument }
    | { valid: false; reason: string; message: string; document?: VerifiedDocument };

const DETAIL_LABELS: Record<string, string> = {
    kind: 'Type / प्रकार',
    lastClassStudied: 'Class studied / कक्षा',
    admissionDate: 'Admission / प्रवेश',
    leavingDate: 'Leaving / छोड़ने की तिथि',
    conduct: 'Conduct / आचरण',
    exam: 'Exam / परीक्षा',
    academicYear: 'Session / सत्र',
    percentage: 'Percentage / प्रतिशत',
    cgpa: 'CGPA',
    grade: 'Grade / श्रेणी',
    rollNumber: 'Roll no. / अनुक्रमांक',
    centre: 'Centre / केंद्र',
    seat: 'Seat / सीट',
    from: 'From / से',
    to: 'To / तक',
    validUntil: 'Valid until / वैध तिथि',
    designation: 'Designation / पद',
};

function formatDate(value: string | null): string {
    if (!value) return '—';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDetail(key: string, value: string | number | null): string {
    if (value === null || value === '') return '—';
    if (key === 'percentage') return `${value}%`;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
    return String(value).replace(/_/g, ' ');
}

export default function VerifyDocumentPage() {
    const { token = '' } = useParams();
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        fetch(`${API_BASE_URL}/verify/${encodeURIComponent(token)}`, { credentials: 'omit' })
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
            .then((body: Outcome) => { if (!cancelled) setOutcome(body); })
            .catch(() => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; };
    }, [token]);

    const doc = outcome?.document;
    const tone = outcome?.valid ? 'ok' : outcome && ['revoked', 'not_genuine', 'not_found'].includes((outcome as { reason: string }).reason) ? 'bad' : 'warn';

    return (
        <div className="min-h-screen bg-muted/30 flex items-start sm:items-center justify-center px-4 py-8">
            <div className="w-full max-w-md rounded-2xl border bg-card shadow-sm overflow-hidden">
                <div className="flex items-center gap-2 px-5 py-3 border-b text-sm text-muted-foreground">
                    <ShieldCheck className="h-4 w-4" />
                    Vidyaverse document verification · दस्तावेज़ सत्यापन
                </div>

                {!outcome && !failed && (
                    <div className="flex items-center justify-center gap-2 p-10 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" /> Checking…
                    </div>
                )}

                {failed && (
                    <div className="p-6 text-center space-y-2">
                        <AlertTriangle className="h-10 w-10 mx-auto text-amber-500" />
                        <p className="font-semibold">Could not check this document right now.</p>
                        <p className="text-sm text-muted-foreground">Check your connection and scan again.</p>
                    </div>
                )}

                {outcome && (
                    <div className="p-5 space-y-5">
                        <div className="flex items-start gap-3">
                            {tone === 'ok' && <CheckCircle2 className="h-9 w-9 text-green-600 shrink-0" />}
                            {tone === 'bad' && <XCircle className="h-9 w-9 text-red-600 shrink-0" />}
                            {tone === 'warn' && <AlertTriangle className="h-9 w-9 text-amber-500 shrink-0" />}
                            <div>
                                <p className="text-lg font-bold leading-tight">
                                    {outcome.valid ? 'Genuine document · मूल दस्तावेज़' : tone === 'bad' ? 'Not valid · अमान्य' : 'Check with the institution'}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    {outcome.valid ? 'Issued by the institution named below and currently valid.' : (outcome as { message: string }).message}
                                </p>
                            </div>
                        </div>

                        {doc && (
                            <div className="rounded-xl border p-4 space-y-3">
                                <div className="flex items-center gap-3">
                                    {doc.holder.photoUrl && (
                                        <img src={doc.holder.photoUrl} alt="" className="h-20 w-16 rounded-md object-cover border" />
                                    )}
                                    <div>
                                        <p className="text-xs uppercase tracking-wide text-muted-foreground">{doc.title}</p>
                                        <p className="text-base font-semibold">{doc.holder.name}</p>
                                        <p className="text-sm text-muted-foreground">{doc.institution.name}</p>
                                    </div>
                                </div>
                                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                                    {doc.number && (<><dt className="text-muted-foreground">Number / क्रमांक</dt><dd className="font-medium break-all">{doc.number}</dd></>)}
                                    <dt className="text-muted-foreground">Issued / जारी</dt><dd className="font-medium">{formatDate(doc.issuedOn)}</dd>
                                    {Object.entries(doc.details).filter(([, v]) => v !== null && v !== '').map(([k, v]) => (
                                        <div key={k} className="contents">
                                            <dt className="text-muted-foreground">{DETAIL_LABELS[k] ?? k}</dt>
                                            <dd className="font-medium capitalize">{formatDetail(k, v)}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        )}

                        {doc && (
                            <p className="text-xs text-muted-foreground">
                                Compare these details with the printed document. If anything differs, the printout has been altered.
                            </p>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
