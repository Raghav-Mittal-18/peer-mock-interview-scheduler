import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ShieldCheck, Calendar, BarChart3, Lock } from 'lucide-react';
import { useAuth } from '../auth/AuthContext.tsx';
import { ApiError } from '../api/client.ts';
import { useToast } from '../components/ui/ToastContext.tsx';
import { AmbientBackground } from '../components/layout/AppShell.tsx';
import { Button, Card, Input, MOTION_EASE, Tabs, Textarea } from '../components/ui/primitives.tsx';
import type { PublicRole, Topic } from '../../shared/types.ts';
import { TOPICS } from '../../shared/types.ts';

type AuthMode = 'login' | 'register' | 'setup-admin';

function scorePasswordStrength(password: string): { score: number; label: string; color: string } {
  if (!password) return { score: 0, label: 'Enter at least 12 characters', color: 'var(--text-muted)' };
  let score = 0;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password)) score += 1;
  if (/[a-z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;
  if (score <= 2) return { score: 1, label: 'Weak', color: 'var(--status-cancelled)' };
  if (score === 3) return { score: 2, label: 'Fair', color: 'var(--status-pending)' };
  if (score === 4) return { score: 3, label: 'Strong', color: 'var(--accent)' };
  return { score: 4, label: 'Very strong', color: 'var(--status-completed)' };
}

export function AuthPage() {
  const { login, register, setupAdmin, adminSetupRequired, sessionExpiredNotice, clearSessionExpiredNotice } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<PublicRole>('student');
  const [bio, setBio] = useState('');
  const [specialties, setSpecialties] = useState<Topic[]>(['DSA']);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const strength = useMemo(() => scorePasswordStrength(password), [password]);

  const tabItems: Array<{ value: AuthMode; label: string }> = [
    { value: 'login', label: 'Sign in' },
    { value: 'register', label: 'Create account' },
    ...(adminSetupRequired ? [{ value: 'setup-admin' as AuthMode, label: 'Admin setup' }] : []),
  ];

  const toggleSpecialty = (topic: Topic) => {
    setSpecialties((prev) =>
      prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic],
    );
  };

  const routeAfterAuth = (userRole: string) => {
    if (userRole === 'admin') navigate('/admin');
    else if (userRole === 'interviewer') navigate('/interviewer');
    else navigate('/');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    clearSessionExpiredNotice();
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const user = await login(email, password);
        notify('Welcome back', `Signed in as ${user.name}.`, 'success');
        routeAfterAuth(user.role);
      } else if (mode === 'register') {
        const user = await register({
          name,
          email,
          password,
          role,
          bio: bio.trim() || undefined,
          specialties: role === 'interviewer' ? specialties : undefined,
        });
        notify('Account created', `Welcome to PeerPrep, ${user.name}.`, 'success');
        routeAfterAuth(user.role);
      } else {
        const user = await setupAdmin({ name, email, password });
        notify('Admin configured', 'First-run administrator account is now active.', 'success');
        routeAfterAuth(user.role);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.details?.[0]?.message || err.message);
      } else {
        setError('Unable to complete request. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <AmbientBackground />

      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: MOTION_EASE }}
          className="lg:col-span-6 space-y-6"
        >
          <span className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)]">
            PeerPrep
          </span>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold leading-tight text-[var(--text-primary)]">
            Structured peer mock interviews, built to scale.
          </h1>
          <p className="text-base text-[var(--text-secondary)] max-w-lg leading-relaxed">
            Book timed sessions with senior interviewers, receive rubric-backed scoring on DSA, communication,
            and project depth, and track steady improvement over time.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            {[
              { icon: Calendar, title: 'Zero double booking', text: 'Atomic slot locking keeps every schedule conflict-free.' },
              { icon: BarChart3, title: 'Rubric feedback', text: 'Track scores across sessions with clear trend visuals.' },
              { icon: ShieldCheck, title: 'Role-scoped access', text: 'Server-enforced student, interviewer, and admin controls.' },
              { icon: Lock, title: 'Protected sessions', text: 'HttpOnly cookies, rotating tokens, and strict validation.' },
            ].map((item) => (
              <div key={item.title} className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                  <item.icon className="h-4 w-4 text-[var(--accent)]" />
                  <span>{item.title}</span>
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">{item.text}</p>
              </div>
            ))}
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.06, ease: MOTION_EASE }}
          className="lg:col-span-6"
        >
          <Card className="p-6 sm:p-8">
            <div className="mb-6">
              <Tabs
                items={tabItems}
                active={mode}
                onChange={(val) => {
                  setMode(val);
                  setError(null);
                }}
              />
            </div>

            {sessionExpiredNotice && (
              <div className="mb-4 rounded-[var(--radius-sm)] bg-[var(--status-pending-bg)] border border-[rgba(245,158,11,0.3)] px-3.5 py-2.5 text-xs text-[var(--status-pending)]">
                Your session expired. Please sign in again to continue.
              </div>
            )}

            {mode === 'setup-admin' && (
              <div className="mb-4 rounded-[var(--radius-sm)] bg-[var(--accent-muted)] border border-[var(--border-accent)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                One-time setup: claim the administrator account for this workspace. This form locks permanently once submitted or when <code className="font-mono">ADMIN_PASSWORD</code> is set in the environment.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-[var(--radius-sm)] bg-[var(--status-cancelled-bg)] border border-[rgba(248,113,113,0.3)] px-3.5 py-2.5 text-xs text-[var(--status-cancelled)]"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {(mode === 'register' || mode === 'setup-admin') && (
                <Input
                  label="Full name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={80}
                />
              )}

              <Input
                label="Email address"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@university.edu"
                autoComplete="email"
                required
              />

              <div className="space-y-2">
                <Input
                  label="Password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter your password' : 'At least 12 characters with mixed types'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={mode === 'login' ? 1 : 12}
                />

                {mode !== 'login' && (
                  <div className="space-y-1">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className="h-1 rounded-full transition-colors"
                          style={{
                            backgroundColor:
                              strength.score >= step ? strength.color : 'rgba(148, 163, 184, 0.18)',
                          }}
                        />
                      ))}
                    </div>
                    <p className="text-[11px]" style={{ color: strength.color }}>
                      {strength.label}
                    </p>
                  </div>
                )}
              </div>

              {mode === 'register' && (
                <>
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Account role</span>
                    <div className="grid grid-cols-2 gap-2">
                      {(['student', 'interviewer'] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setRole(option)}
                          className={`px-3 py-2.5 rounded-[var(--radius-sm)] text-sm font-medium border transition-colors cursor-pointer capitalize ${
                            role === option
                              ? 'bg-[var(--accent-muted)] border-[var(--border-accent)] text-[var(--accent)]'
                              : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  </div>

                  {role === 'interviewer' && (
                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-[var(--text-secondary)]">Interview topics</span>
                      <div className="flex flex-wrap gap-2">
                        {TOPICS.map((topic) => {
                          const selected = specialties.includes(topic);
                          return (
                            <button
                              key={topic}
                              type="button"
                              onClick={() => toggleSpecialty(topic)}
                              className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium border transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-[var(--accent-muted)] border-[var(--border-accent)] text-[var(--accent)]'
                                  : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                              }`}
                            >
                              {topic}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <Textarea
                    label="Short bio (optional)"
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Share your target roles, coursework, or interview focus areas."
                    maxLength={400}
                  />
                </>
              )}

              <Button type="submit" loading={submitting} size="lg" className="w-full mt-2">
                {mode === 'login'
                  ? 'Sign in'
                  : mode === 'register'
                    ? 'Create account'
                    : 'Claim administrator account'}
              </Button>
            </form>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
