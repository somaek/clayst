import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { Users, Check, ArrowRight, LogOut, AlertCircle } from 'lucide-react';
import { HouseholdInvite } from '../types';

interface InviteJoinCardProps {
  user: User;
  pendingInvites: HouseholdInvite[];
  urlInviteToken: string | null;
  urlHouseholdId: string | null;
  onAcceptInvite: (invite: HouseholdInvite) => Promise<void>;
  onStartOwnHousehold: () => void;
  onSignOut: () => Promise<void>;
}

export const InviteJoinCard: React.FC<InviteJoinCardProps> = ({
  user,
  pendingInvites,
  urlInviteToken,
  urlHouseholdId,
  onAcceptInvite,
  onStartOwnHousehold,
  onSignOut,
}) => {
  const [joiningInviteId, setJoiningInviteId] = useState<string | null>(null);
  const [joinError, setJoinError] = useState('');

  // Sort URL-matched invite first if present
  const sortedInvites = [...pendingInvites].sort((a, b) => {
    const aMatch =
      (urlHouseholdId && a.householdId === urlHouseholdId) ||
      (urlInviteToken && a.inviteToken === urlInviteToken);
    const bMatch =
      (urlHouseholdId && b.householdId === urlHouseholdId) ||
      (urlInviteToken && b.inviteToken === urlInviteToken);
    if (aMatch && !bMatch) return -1;
    if (!aMatch && bMatch) return 1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  const handleJoin = async (invite: HouseholdInvite) => {
    setJoiningInviteId(invite.id);
    setJoinError('');
    try {
      await onAcceptInvite(invite);
    } catch (err) {
      setJoinError(
        err instanceof Error
          ? err.message
          : 'Could not join household. Please try again.'
      );
    } finally {
      setJoiningInviteId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-5 sm:p-8">
      <div className="max-w-lg w-full rounded-3xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-7 sm:p-9 space-y-6 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/image_04dd6c6e.png"
              alt="Clay St logo"
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-2xl object-cover border border-[var(--border-subtle)]"
            />
            <div>
              <h1 className="text-xl font-display font-bold text-[var(--text-primary)]">
                Household Invitation
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Signed in as {user.email}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            aria-label="Sign out"
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Switch
          </button>
        </div>

        {joinError && (
          <div className="rounded-2xl bg-[#B93829]/10 border border-[#B93829]/30 p-3.5 text-xs font-semibold text-[#B93829] dark:text-[#F3A78C] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{joinError}</span>
          </div>
        )}

        <div className="space-y-3">
          {sortedInvites.map((invite) => {
            const isJoining = joiningInviteId === invite.id;
            return (
              <div
                key={invite.id}
                className="rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-5 space-y-4"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-terracotta)] shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-display font-semibold text-[var(--text-primary)]">
                      {invite.householdName}
                    </h2>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                      Invited by {invite.invitedByName} ·{' '}
                      <span className="font-bold text-[var(--text-primary)]">
                        {invite.role === 'admin' ? 'Admin' : 'Member'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={Boolean(joiningInviteId)}
                  onClick={() => void handleJoin(invite)}
                  className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  {isJoining
                    ? 'Joining Household...'
                    : `Join ${invite.householdName}`}
                </button>
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <span className="text-xs text-[var(--text-muted)]">
            Or set up a separate household
          </span>
          <button
            type="button"
            onClick={onStartOwnHousehold}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] hover:border-[var(--accent-terracotta)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            Start My Own
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
