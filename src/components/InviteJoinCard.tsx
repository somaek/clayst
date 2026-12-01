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
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-lg w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 sm:p-6 space-y-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/image_04dd6c6e.png"
              alt="Clay St logo"
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-xl object-cover border border-[var(--border-subtle)] shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-xl font-display font-bold text-[var(--text-primary)] leading-tight">
                Household Invitation
              </h1>
              <p className="text-sm text-[var(--text-secondary)] truncate">
                Signed in as {user.email}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            aria-label="Sign out"
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4" />
            Switch
          </button>
        </div>

        {joinError && (
          <div className="rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{joinError}</span>
          </div>
        )}

        <div className="space-y-2.5">
          {sortedInvites.map((invite) => {
            const isJoining = joiningInviteId === invite.id;
            return (
              <div
                key={invite.id}
                className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-4 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-terracotta)] shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-display font-semibold text-[var(--text-primary)] leading-tight">
                      {invite.householdName}
                    </h2>
                    <div className="text-sm text-[var(--text-secondary)] mt-0.5">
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
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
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

        <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <span className="text-sm text-[var(--text-muted)]">
            Or set up a separate household
          </span>
          <button
            type="button"
            onClick={onStartOwnHousehold}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-container)] hover:border-[var(--accent-terracotta)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Start My Own
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
