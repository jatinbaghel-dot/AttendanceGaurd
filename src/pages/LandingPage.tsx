import { Link } from 'react-router-dom';
import {
  QrCode,
  ScanFace,
  MapPin,
  Sparkles,
  GraduationCap,
  Building2,
  ArrowRight,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';

export function LandingPage() {
  return (
    <div className="space-y-10 py-2 sm:py-6">
      {/* Rich Royal-Plum Hero for Colleges & Companies */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#230947] via-[#4a117a] to-[#7e22ce] p-8 text-white shadow-xl sm:p-12">
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-fuchsia-500/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-10 h-64 w-64 rounded-full bg-amber-400/15 blur-3xl" />

        <div className="relative mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-white/10 px-4 py-1.5 text-xs font-semibold text-amber-200 backdrop-blur-sm">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <span>BUILT FOR COLLEGES, UNIVERSITIES &amp; COMPANIES</span>
          </div>

          <div className="mt-5 flex justify-center">
            <BrandLogo size={54} />
          </div>

          <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-5xl">
            Smart attendance for{' '}
            <span className="font-serif italic text-amber-300">modern</span>{' '}
            campuses &amp; teams.
          </h1>

          <p className="mt-4 text-base text-purple-100/90 sm:text-lg">
            attendanceGaurd helps colleges and organizations eliminate proxy check-ins
            with live rotating QR codes, instant face verification, and accurate
            location boundaries—giving faculty, HR, and admins real-time visibility.
          </p>

          {/* Feature pill tags */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs font-medium text-purple-100">
            {[
              'Live Rotating QR',
              'Instant Face Check',
              'Liveness Protection',
              'Location Geofencing',
              'Real-Time Reports',
              'Admin Approval Flow',
            ].map((pill) => (
              <span
                key={pill}
                className="rounded-full border border-white/20 bg-white/10 px-3 py-1 backdrop-blur-xs"
              >
                {pill}
              </span>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/login"
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 px-5 py-3 text-sm font-bold text-[#230947] shadow-md hover:from-amber-300 hover:to-amber-400 transition"
            >
              <GraduationCap className="h-4 w-4" />
              <span>Member Sign In</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/signup"
              className="inline-flex items-center gap-2 rounded-xl border border-white/30 bg-white/15 px-5 py-3 text-sm font-semibold text-white backdrop-blur-sm hover:bg-white/25 transition"
            >
              <span>Student Registration</span>
            </Link>
            <Link
              to="/teacher-register"
              className="inline-flex items-center gap-2 rounded-xl border border-fuchsia-300/40 bg-fuchsia-500/20 px-5 py-3 text-sm font-semibold text-fuchsia-100 backdrop-blur-sm hover:bg-fuchsia-500/30 transition"
            >
              <Building2 className="h-4 w-4" />
              <span>Faculty / Team Lead Sign Up</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 3-Factor Architecture Cards */}
      <section className="grid gap-5 sm:grid-cols-3">
        <FeatureCard
          icon={<QrCode className="h-5 w-5 text-purple-700" />}
          accent="from-purple-500 to-fuchsia-500"
          title="Dynamic Rotating QR Codes"
          description="Session QR codes refresh automatically every 30 seconds on the presenter screen, preventing screenshot sharing outside the room."
        />
        <FeatureCard
          icon={<ScanFace className="h-5 w-5 text-fuchsia-700" />}
          accent="from-fuchsia-500 to-pink-500"
          title="Privacy-First Face Verification"
          description="Quick liveness and facial verification confirm the right person is checking in—without storing raw photos or video."
        />
        <FeatureCard
          icon={<MapPin className="h-5 w-5 text-amber-700" />}
          accent="from-amber-400 to-orange-500"
          title="Accurate Location Boundaries"
          description="Every check-in is verified against the exact classroom, office, or branch perimeter so attendance stays 100% authentic."
        />
      </section>

      {/* Role Portals */}
      <section className="grid gap-5 sm:grid-cols-2">
        <div className="rounded-2xl border border-purple-200/80 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2.5 text-sm font-bold text-[#230947]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-100 text-purple-700">
              <GraduationCap className="h-4 w-4" />
            </span>
            <span>For Colleges &amp; Students</span>
          </div>
          <p className="mt-2.5 text-sm text-slate-600">
            Verify students against your institution&apos;s official roll-number roster in
            seconds. Students sign in with their roll number, complete a one-time face
            setup, and mark class attendance effortlessly.
          </p>
          <div className="mt-4 flex gap-4 text-xs font-semibold">
            <Link to="/signup" className="text-purple-700 hover:text-purple-900">
              Register with Roll No →
            </Link>
            <Link to="/login" className="text-slate-600 hover:text-[#230947]">
              Sign In →
            </Link>
          </div>
        </div>

        <div className="rounded-2xl border border-purple-200/80 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2.5 text-sm font-bold text-[#230947]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
              <Building2 className="h-4 w-4" />
            </span>
            <span>For Faculty, HR &amp; Organizations</span>
          </div>
          <p className="mt-2.5 text-sm text-slate-600">
            Streamline daily lectures, training workshops, and workplace check-ins.
            Faculty and team leads run live sessions with instant CSV exports while
            administrators manage approvals, locations, and audit reports.
          </p>
          <div className="mt-4 flex gap-4 text-xs font-semibold">
            <Link to="/teacher-register" className="text-purple-700 hover:text-purple-900">
              Register as Faculty / Lead →
            </Link>
            <Link to="/login" className="text-slate-600 hover:text-[#230947]">
              Admin &amp; Staff Login →
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

function FeatureCard({
  icon,
  accent,
  title,
  description,
}: {
  icon: React.ReactNode;
  accent: string;
  title: string;
  description: string;
}) {
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-purple-200/70 bg-white p-6 shadow-xs transition hover:-translate-y-0.5 hover:shadow-md">
      <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${accent}`} />
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-50">
        {icon}
      </div>
      <h2 className="mt-4 text-base font-bold text-[#1e103c]">{title}</h2>
      <p className="mt-1.5 text-sm text-slate-600">{description}</p>
    </div>
  );
}
