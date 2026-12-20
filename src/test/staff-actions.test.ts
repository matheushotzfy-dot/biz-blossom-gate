import { describe, expect, it } from 'vitest';
import { staffActionFlags, isKycPending } from '@/features/staff/staffActions';
import { togglePermission } from '@/features/staff/staffPolicy';
describe('Staff panel actions', () => {
  it('maps granted keys to actions', () => expect(staffActionFlags(['approve_kyc', 'edit_fees', 'edit_seller_notes', 'view_transactions'])).toMatchObject({ approveKyc: true, rejectKyc: false, editFees: true, editNotes: true, viewTransactions: true, viewSupport: false }));
  it('ignores legacy dotted key for transactions', () => expect(staffActionFlags(['transactions.view']).viewTransactions).toBe(false));
  it('grants nothing without permissions', () => expect(Object.values(staffActionFlags(undefined)).some(Boolean)).toBe(false));
  it('respond_support only counts with view_support, like the server', () => {
    expect(staffActionFlags(['respond_support'])).toMatchObject({ viewSupport: false, respondSupport: false });
    expect(staffActionFlags(['view_support'])).toMatchObject({ viewSupport: true, respondSupport: false });
    expect(staffActionFlags(['view_support', 'respond_support'])).toMatchObject({ viewSupport: true, respondSupport: true });
  });
  it('turning on respond also turns on view; turning off view turns off respond', () => {
    expect(togglePermission(['edit_fees'], 'respond_support', true).sort()).toEqual(['edit_fees', 'respond_support', 'view_support']);
    expect(togglePermission(['view_support', 'respond_support', 'edit_fees'], 'view_support', false)).toEqual(['edit_fees']);
    expect(togglePermission(['view_support', 'respond_support'], 'respond_support', false)).toEqual(['view_support']);
    expect(togglePermission(['view_support'], 'view_support', true)).toEqual(['view_support']);
  });
  it('only submitted verifications are reviewable', () => { expect(isKycPending('pending_review')).toBe(true); expect(isKycPending('pending')).toBe(false); expect(isKycPending('approved')).toBe(false); });
});
