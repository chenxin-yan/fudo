import { Expr, Schema, Spec } from 'fudokit';
import type { Driver } from 'fudokit/testing';

export const Reservation = Spec.define('Reservation', {
  state: {
    phase: Schema.literals('idle', 'asking', 'pending', 'confirming', 'done'),
    owner: Schema.literals('free', 'mine', 'other', 'booked'),
  },
  rules: ({ phase, owner }) => {
    const idle = Expr.eq(phase, 'idle');
    const pending = Expr.eq(phase, 'pending');
    const mine = Expr.eq(owner, 'mine');
    const free = Expr.eq(owner, 'free');
    const confirming = Expr.eq(phase, 'confirming');
    return [
      Spec.init(idle),
      Spec.init(free),
      Spec.action('Reserve', { when: idle, updates: [Spec.set(phase, 'asking')] }),
      Spec.action('Held', {
        when: Expr.eq(phase, 'asking'),
        updates: [Spec.set(phase, 'pending'), Spec.set(owner, 'mine')],
      }),
      Spec.action('Expire', { when: Expr.and(pending, mine), updates: [Spec.set(owner, 'free')] }),
      Spec.action('TakeOther', { when: Expr.and(pending, free), updates: [Spec.set(owner, 'other')] }),
      Spec.action('AdminCancel', { when: Expr.and(pending, mine), updates: [Spec.set(owner, 'free')] }),
      Spec.action('Confirm', { when: pending, updates: [Spec.set(phase, 'confirming')] }),
      Spec.action('Booked', {
        when: Expr.and(confirming, mine),
        updates: [Spec.set(owner, 'booked'), Spec.set(phase, 'done')],
      }),
      Spec.action('Denied', { when: Expr.and(confirming, Expr.not(mine)), updates: [Spec.set(phase, 'done')] }),
      Spec.terminal(Expr.eq(phase, 'done')),
    ];
  },
});

export const Guest = Spec.project(Reservation, {
  commands: [{ name: 'Reserve', payload: Schema.literals('A') }, 'Confirm'],
  observations: ['owner'],
  outcomes: { Reserve: ['Held'], Confirm: ['Booked', 'Denied'] },
  hidden: ['Expire', 'TakeOther'],
  excluded: ['AdminCancel'],
  observeAt: 'outcome',
});

// A controlled clock lets this adapter exercise a real scheduling choice, not just name a target.
export const reservations = {
  revision: 'room-A/1',
  inputs: { Reserve: ['A'] },
  controls: { delay: { command: 'Confirm', attempts: [2], aim: 'Denied' } },
  supportedControls: ['delay'],
  setup() {
    const rooms = new Map<string, { guest: string; expires: number; booked: boolean }>();
    let now = 0;
    function claim(room: string, guest: string) {
      const existing = rooms.get(room);
      if (existing && (existing.booked || existing.expires > now)) {
        return false;
      }
      rooms.set(room, { guest, expires: now + 60, booked: false });
      return true;
    }
    return {
      commands: {
        Reserve(room) {
          if (!claim(room, 'guest')) {
            throw new Error('Room unavailable');
          }
          return 'Held';
        },
        Confirm(context) {
          if (context.control === 'delay') {
            now += 61;
            context.fired();
            claim('A', 'other');
          }
          const hold = rooms.get('A');
          if (!hold || hold.expires <= now || hold.guest !== 'guest') {
            return 'Denied';
          }
          hold.booked = true;
          return 'Booked';
        },
      },
      observe() {
        const hold = rooms.get('A');
        return { owner: !hold ? 'free' : hold.booked ? 'booked' : hold.guest === 'guest' ? 'mine' : 'other' };
      },
      close: () => rooms.clear(),
    };
  },
} satisfies Driver<typeof Guest>;

export const bookingBounds = { maxCommands: 2, maxCases: 2, endOn: ['Booked', 'Denied'] } as const;
