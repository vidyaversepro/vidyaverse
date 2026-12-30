import { motion } from 'framer-motion';
import { GraduationCap, Trophy, ClipboardList, Camera, Users, BookOpen } from 'lucide-react';
import type { CSSProperties } from 'react';
import CardMandala from './CardMandala';

const useCases = [
    {
        icon: GraduationCap,
        title: 'Admission Season Rush',
        desc: 'Upload the whole admission list once. Records are created together, and ID cards are printed in one batch.',
        stat: 'Bulk upload',
        color: 'var(--ink-peacock)',
        rgbVar: '--peacock-teal-rgb',
    },
    {
        icon: Trophy,
        title: 'Award Day Ceremonies',
        desc: 'Certificates for annual day: choose a template, select the students and generate them together.',
        stat: '3-click generation',
        color: 'var(--ink-indigo)',
        rgbVar: '--indigo-rgb',
    },
    {
        icon: ClipboardList,
        title: 'Exam Time Chaos',
        desc: 'Hall tickets with seat numbers, and marksheets with grades worked out for you, from one dashboard.',
        stat: 'Grades worked out',
        color: 'var(--ink-clay)',
        rgbVar: '--deep-saffron-rgb',
    },
    {
        icon: Camera,
        title: 'Photo Day Workflow',
        desc: 'Upload one group photo. AI finds each face and suggests the matching student for you to confirm.',
        stat: 'AI face matching',
        color: 'var(--ink-teal)',
        rgbVar: '--teal-rgb',
    },
    {
        icon: Users,
        title: 'Parent Communication',
        desc: 'Notices, fee reminders and payment links reach parents on WhatsApp, from the same record the school keeps.',
        stat: 'On WhatsApp',
        color: 'var(--ink-lotus)',
        rgbVar: '--lotus-pink-rgb',
    },
    {
        icon: BookOpen,
        title: 'Transfer Season',
        desc: 'Transfer certificates carry a signed QR code. Another school can scan it and check it, without a login.',
        stat: 'Signed QR',
        color: 'var(--ink-kumkum)',
        rgbVar: '--brand-rgb',
    },
];

export default function UseCases() {
    return (
        <section id="use-cases" className="px-[clamp(16px,4vw,28px)] py-[clamp(64px,9vw,110px)]" style={{ background: 'var(--surface)' }}>
            <div className="max-w-[1200px] mx-auto">
                <motion.div
                    initial={{ opacity: 0, y: 26 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, margin: '-60px' }}
                    transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                    className="text-center max-w-[720px] mx-auto mb-14"
                >
                    <span className="text-xs font-bold tracking-[0.16em] uppercase" style={{ color: 'var(--brand)' }}>
                        Through the school year
                    </span>
                    <h2
                        className="my-3.5 leading-[1.08] text-[clamp(30px,5.2vw,54px)]"
                        style={{ fontFamily: 'var(--font-display)', color: 'var(--text)' }}
                    >
                        The busy days, made simpler.
                    </h2>
                    <p className="leading-[1.6] text-[clamp(15px,2vw,19px)] [text-wrap:pretty]" style={{ color: 'var(--text2)' }}>
                        What Vidyaverse does for your office when the work comes all at once.
                    </p>
                </motion.div>

                <div className="grid gap-[22px]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
                    {useCases.map((uc, i) => (
                        <motion.div
                            key={uc.title}
                            initial={{ opacity: 0, y: 26 }}
                            whileInView={{ opacity: 1, y: 0 }}
                            viewport={{ once: true, margin: '-40px' }}
                            transition={{ duration: 0.7, delay: (i % 3) * 0.07, ease: [0.16, 1, 0.3, 1] }}
                            className="lg-module-card relative overflow-hidden p-7 rounded-[22px]"
                            style={{
                                '--mc': `var(${uc.rgbVar})`,
                                background: 'var(--elevated)',
                                border: '1px solid var(--border-soft)',
                                boxShadow: '0 2px 18px rgb(var(--night-ink-rgb) / 0.05)',
                            } as CSSProperties}
                        >
                            <CardMandala color={uc.color} />
                            <span
                                className="w-14 h-14 rounded-[15px] flex items-center justify-center mb-[18px]"
                                style={{ background: `rgb(var(${uc.rgbVar}) / 0.12)`, color: uc.color }}
                            >
                                <uc.icon size={26} strokeWidth={1.7} />
                            </span>
                            <span
                                className="inline-block text-[11px] font-bold tracking-[0.06em] uppercase px-[11px] py-[5px] rounded-full mb-3.5"
                                style={{ color: uc.color, background: `rgb(var(${uc.rgbVar}) / 0.1)` }}
                            >
                                {uc.stat}
                            </span>
                            <h3 className="text-[19px] font-extrabold mb-2.5" style={{ color: 'var(--text)' }}>
                                {uc.title}
                            </h3>
                            <p className="text-[13.5px] leading-[1.6]" style={{ color: 'var(--text2)' }}>
                                {uc.desc}
                            </p>
                        </motion.div>
                    ))}
                </div>
            </div>
        </section>
    );
}
