/**
 * Inventory shell - Settings.
 *
 * Company profile, plan/limits, team + pending invites, and logout. Tally export entry point included.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Modal, Pressable, Alert, Platform } from 'react-native';
import QRCode from 'react-qr-code';
import {
  Card,
  Badge,
  Button,
  Input,
  Select,
  LoadingSkeleton,
  BusyOverlay,
  useBusy,
  CompanyLogo,
  OverflowMenu,
  toast,
} from '@/components/ui';
import { pickImage } from '@/utils/pick-image';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  useCompany,
  useUpdateCompany,
  useCompanyLogoUpload,
  useSubscription,
  useUsers,
  usePendingInvites,
  useCreateInvite,
  useRevokeInvite,
  useReportSettings,
  useUpdateReportSettings,
} from '@/services/settings.queries';
import {
  useCompanyUnits,
  useCreateCompanyUnit,
  useDeactivateCompanyUnit,
} from '@/services/unit.queries';
import { downloadTallyXml } from '@/services/report-download';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '@/constants/i18n';
import {
  INVENTORY_VERTICAL_LABELS,
  gstinSchema,
  hasInventoryFeature,
  panSchema,
  phoneSchema,
  type InventoryVertical,
  type SubscriptionPlanKey,
} from '@buildflow/shared';
import {
  downloadGstPackExport,
  useCreateGstPack,
  useDeleteGstPack,
  useOwnerGstPacks,
  useRevokeAuditor,
} from '@/services/auditor.queries';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { inventoryPageListPadding } from '@/components/inventory/InventoryScreenList';
import {
  useWhatsAppBridgeStatus,
  useRequestWhatsAppQr,
  useDisconnectWhatsApp,
  useEmailInboxSettings,
  useSaveEmailInboxSettings,
  useTestEmailInbox,
  useSkipEmailInboxHistory,
  useStopEmailInbox,
} from '@/services/inbound-orders.queries';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';

export default function InventorySettingsScreen() {
  const { busy, run, clearBusy } = useBusy();
  const router = useRouter();
  const params = useLocalSearchParams<{ paid?: string }>();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const refreshUser = useAuthStore((s) => s.refreshUser);
  const { translate } = useInventoryLanguage();
  const { data: company } = useCompany();
  const { data: reportSettings } = useReportSettings();
  const { data: subscription, refetch: refetchSubscription } = useSubscription();
  const { data: users } = useUsers();
  const { data: invites } = usePendingInvites();
  const createInvite = useCreateInvite();
  const revokeInvite = useRevokeInvite();
  const revokeAuditor = useRevokeAuditor();
  const canManageGstPacks = user?.role === 'OWNER' || user?.role === 'INVENTORY_MANAGER';
  const { data: gstPacks } = useOwnerGstPacks(canManageGstPacks);
  const createGstPack = useCreateGstPack();
  const deleteGstPack = useDeleteGstPack();
  const [packStart, setPackStart] = useState('');
  const [packEnd, setPackEnd] = useState('');
  const [packLabel, setPackLabel] = useState('');
  const [packCadence, setPackCadence] = useState<'MONTHLY' | 'QUARTERLY'>('MONTHLY');
  const [packDay, setPackDay] = useState('5');
  const confirmClearPack = (message: string, onConfirm: () => void) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(message)) onConfirm();
      return;
    }
    Alert.alert('Clear GST pack?', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: onConfirm },
    ]);
  };
  const clearGstPack = async (packId: string) => {
    try {
      await deleteGstPack.mutateAsync(packId);
      toast.success('Pack cleared');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not clear');
    }
  };
  const updateCompany = useUpdateCompany();
  const { data: companyUnits } = useCompanyUnits(true);
  const createUnit = useCreateCompanyUnit();
  const deactivateUnit = useDeactivateCompanyUnit();
  const uploadLogo = useCompanyLogoUpload();
  const updateReportSettings = useUpdateReportSettings();
  const canEditLogo = user?.role === 'OWNER' || user?.role === 'INVENTORY_MANAGER';
  const enterpriseIm = isEnterpriseImSurface();
  /** INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.1): vertical starter catalog. */
  const kiranaEnabled = hasInventoryFeature(
    (user?.subscriptionPlan ?? 'INVENTORY') as SubscriptionPlanKey,
    'kirana_catalog',
  );
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inventoryLanguage, setInventoryLanguage] = useState<SupportedLanguage>('en');
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 2.5): credit-limit policy (OWNER). */
  const [creditPolicy, setCreditPolicy] = useState<'ALLOW' | 'WARN' | 'BLOCK'>('WARN');
  const [multiUnitEnabled, setMultiUnitEnabled] = useState(false);
  const [newUnitName, setNewUnitName] = useState('');
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 4.4): PO approval thresholds (OWNER). */
  const [poAutoApproveBelow, setPoAutoApproveBelow] = useState('');
  const [poOwnerApproveAbove, setPoOwnerApproveAbove] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bankBeneficiaryName, setBankBeneficiaryName] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankBranch, setBankBranch] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [fssaiLicenceNo, setFssaiLicenceNo] = useState('');
  const [distributorDiscountPct, setDistributorDiscountPct] = useState('20');
  const [customerDiscountPct, setCustomerDiscountPct] = useState('23');

  const [auditorIncludeNonGst, setAuditorIncludeNonGst] = useState(false);

  useEffect(() => {
    if (company?.auditorPackCadence) setPackCadence(company.auditorPackCadence);
    if (company?.auditorPackDay != null) setPackDay(String(company.auditorPackDay));
  }, [company?.auditorPackCadence, company?.auditorPackDay]);

  useEffect(() => {
    setAuditorIncludeNonGst(Boolean(company?.auditorIncludeNonGst));
  }, [company?.auditorIncludeNonGst]);

  useEffect(() => {
    if (company?.creditLimitPolicy) setCreditPolicy(company.creditLimitPolicy);
  }, [company?.creditLimitPolicy]);

  useEffect(() => {
    setMultiUnitEnabled(Boolean(company?.multiUnitEnabled));
  }, [company?.multiUnitEnabled]);

  useEffect(() => {
    const code = reportSettings?.inventoryLanguage;
    if (SUPPORTED_LANGUAGES.some((lang) => lang.code === code)) {
      setInventoryLanguage(code as SupportedLanguage);
    } else {
      setInventoryLanguage('en');
    }
  }, [reportSettings?.inventoryLanguage]);

  useEffect(() => {
    if (company?.poAutoApproveBelow != null) setPoAutoApproveBelow(String(company.poAutoApproveBelow));
    if (company?.poOwnerApproveAbove != null) setPoOwnerApproveAbove(String(company.poOwnerApproveAbove));
  }, [company?.poAutoApproveBelow, company?.poOwnerApproveAbove]);

  useEffect(() => {
    if (!company) return;
    setGstin(company.gstin ?? '');
    setPan(company.pan ?? '');
  }, [company]);

  useEffect(() => {
    if (params.paid !== '1') return;
    void refetchSubscription();
    void refreshUser();
    toast.success('Payment received. Your plan will activate shortly.');
  }, [params.paid, refetchSubscription, refreshUser]);

  useEffect(() => {
    if (!reportSettings) return;
    setBankAccountNo(reportSettings.bankAccountNo ?? '');
    setBankBeneficiaryName(reportSettings.bankBeneficiaryName ?? '');
    setBankName(reportSettings.bankName ?? '');
    setBankBranch(reportSettings.bankBranch ?? '');
    setBankIfsc(reportSettings.bankIfsc ?? '');
    setCompanyPhone(reportSettings.companyPhone ?? '');
    setCompanyEmail(reportSettings.companyEmail ?? '');
    setFssaiLicenceNo(reportSettings.fssaiLicenceNo ?? '');
    if (reportSettings.distributorDiscountPct != null) {
      setDistributorDiscountPct(String(reportSettings.distributorDiscountPct));
    }
    if (reportSettings.customerDiscountPct != null) {
      setCustomerDiscountPct(String(reportSettings.customerDiscountPct));
    }
  }, [reportSettings]);

  const savePoApproval = async () => {
    await run(async () => {
      try {
        const below = poAutoApproveBelow === '' ? 0 : Number(poAutoApproveBelow);
        const above = poOwnerApproveAbove === '' ? 0 : Number(poOwnerApproveAbove);
        if (!Number.isFinite(below) || below < 0 || !Number.isFinite(above) || above < 0) {
          toast.error('Enter valid amounts (₹).');
          return;
        }
        await updateCompany.mutateAsync({ poAutoApproveBelow: below, poOwnerApproveAbove: above });
        toast.success('PO approval thresholds saved');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not save thresholds');
      }
    });
  };

  const shopTypeLabel = company?.inventoryVertical
    ? INVENTORY_VERTICAL_LABELS[company.inventoryVertical as InventoryVertical] ??
      company.inventoryVertical
    : 'Not set';

  const gstLiveError = gstin.trim()
    ? gstinSchema.safeParse(gstin).success
      ? undefined
      : 'Enter a valid 15-character GSTIN'
    : undefined;
  const panLiveError = pan.trim()
    ? panSchema.safeParse(pan).success
      ? undefined
      : 'Enter a valid 10-character PAN'
    : undefined;

  const saveTaxIds = async () => {
    if (gstLiveError || panLiveError) {
      toast.error('Fix GSTIN / PAN before saving');
      return;
    }
    await run(async () => {
      try {
        await updateCompany.mutateAsync({
          gstin: gstin.trim().toUpperCase(),
          pan: pan.trim().toUpperCase(),
        });
        toast.success('GSTIN and PAN saved');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not save GSTIN / PAN');
      }
    });
  };

  const saveCreditPolicy = async () => {
    await run(async () => {
      try {
        await updateCompany.mutateAsync({ creditLimitPolicy: creditPolicy });
        toast.success('Credit limit policy saved');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not save credit policy');
      }
    });
  };

  const saveInventoryLanguage = async () => {
    await run(async () => {
      try {
        await updateReportSettings.mutateAsync({ inventoryLanguage });
        toast.success(translate('inventory.settings.language.saved', 'Inventory language saved'));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not save inventory language');
      }
    });
  };

  const pickAndUploadLogo = async () => {
    // Pick outside `run()` — on web, cancelling the file dialog must not leave
    // BusyOverlay stuck (expo-image-picker never resolves on cancel).
    try {
      const result = await pickImage({ allowsEditing: true, aspect: [1, 1] });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const filename = asset.fileName ?? `company-logo-${Date.now()}.jpg`;
      const contentType = asset.mimeType ?? 'image/jpeg';
      await run(async () => {
        try {
          const logoUrl = await uploadLogo.mutateAsync({
            uri: asset.uri,
            filename,
            contentType,
          });
          await updateCompany.mutateAsync({ logoUrl });
          await refreshUser();
          toast.success('Company logo updated — it will appear on invoices');
        } catch (e) {
          toast.error(e instanceof Error ? e.message : 'Could not upload logo');
        }
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not open photo library');
    }
  };

  const clearLogo = async () => {
    await run(async () => {
      try {
        await updateCompany.mutateAsync({ logoUrl: null });
        await refreshUser();
        toast.success('Company logo removed');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not remove logo');
      }
    });
  };

  return (
    <View className="flex-1 bg-surface">
      <BusyOverlay visible={busy} title="Saving settings…" onDismiss={clearBusy} />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 16, paddingBottom: inventoryPageListPadding() + 16 }}
      >
        <Text className="text-2xl font-bold text-text mb-1">
          {translate('inventory.tab.settings', 'Settings')}
        </Text>
        <Text className="text-sm text-muted mb-4">Inventory account · {user?.companyName}</Text>

        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">My account</Text>
          <Text className="text-xs text-muted mb-3">
            Login email and mobile for this user. Add the missing contact anytime.
          </Text>
          <Text className="text-sm text-text mb-1">{user?.name}</Text>
          <Text className="text-xs text-muted mb-3">
            {[user?.phone, user?.email && !user.email.endsWith('@phone.buildflow.local') ? user.email : null]
              .filter(Boolean)
              .join(' · ') || 'Phone or email not set'}
          </Text>
          <Button
            label="Edit login contacts"
            variant="secondary"
            size="sm"
            onPress={() => router.push('/inventory/profile' as never)}
          />
        </Card>

        {/* Plan card */}
        <Card className="p-5 mb-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-base font-bold text-text">Plan</Text>
            <Badge
              label={subscription?.status ?? 'TRIAL'}
              color={subscription?.status === 'ACTIVE' ? 'success' : 'warning'}
            />
          </View>
          <Text className="text-xs text-muted mt-1">
            {enterpriseIm ? 'Enterprise inventory' : 'BuildFlow Inventory'}
            {subscription?.status === 'TRIAL' && subscription.daysRemaining != null
              ? ` · ${subscription.daysRemaining} day${subscription.daysRemaining === 1 ? '' : 's'} left in trial`
              : subscription?.status === 'ACTIVE'
                ? enterpriseIm
                  ? ' · active'
                  : ` · ${subscription.billingInterval === 'YEARLY' ? 'yearly' : 'monthly'} billing`
                : enterpriseIm
                  ? ''
                  : ' · 14-day trial'}
          </Text>
          {subscription?.pendingBillingInterval === 'MONTHLY' && !enterpriseIm ? (
            <Text className="text-[11px] text-muted mt-2">
              Switches to monthly after this yearly period. Unused yearly time is not refunded.
            </Text>
          ) : null}
          <View className="flex-row gap-6 mt-4">
            <View>
              <Text className="text-xs text-muted">Stores</Text>
              <Text className="text-lg font-bold text-primary">
                {subscription?.usage?.projectCount ?? 1} / {subscription?.usage?.maxProjects ?? 1}
              </Text>
            </View>
            <View>
              <Text className="text-xs text-muted">Users</Text>
              <Text className="text-lg font-bold text-primary">
                {subscription?.usage?.userCount ?? 0}
                {' / '}
                {enterpriseIm
                  ? subscription?.usage?.maxUsers == null
                    ? 'Unlimited'
                    : subscription.usage.maxUsers
                  : subscription?.usage?.maxUsers ?? 10}
              </Text>
            </View>
          </View>
          {/* SaaS plan amounts / Razorpay checkout hidden for now (contact sales). */}
        </Card>
        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">
            {translate('inventory.settings.language.title', 'Language')}
          </Text>
          <Text className="text-xs text-muted mb-3">
            {translate(
              'inventory.settings.language.help',
              'Choose the inventory app language. This affects only the inventory system.',
            )}
          </Text>
          <Select
            label={translate('inventory.settings.language.label', 'App language')}
            value={inventoryLanguage}
            onChange={(v) => v && setInventoryLanguage(v as SupportedLanguage)}
            options={SUPPORTED_LANGUAGES.map((lang) => ({
              title: `${lang.flag} ${lang.label}`,
              value: lang.code,
            }))}
            disabled={user?.role !== 'OWNER'}
          />
          {user?.role === 'OWNER' ? (
            <View className="mt-3">
              <Button
                label={translate('inventory.settings.language.save', 'Save language')}
                variant="secondary"
                size="sm"
                loading={updateReportSettings.isPending}
                onPress={saveInventoryLanguage}
              />
            </View>
          ) : null}
        </Card>
        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">Shop type</Text>
          <Text className="text-xs text-muted mb-3">
            Chosen at signup and cannot be changed. Retailer: product library plus batch/expiry.
            Wholesaler: distributor and customer sell prices. Manufacturer: recipes, production, and
            buyer orders.
          </Text>
          <Text className="text-sm font-semibold text-text">{shopTypeLabel}</Text>
        </Card>
        {/* Phase 11.5: selective SKU library replaces copying the full pack. */}
        {kiranaEnabled && (company?.inventoryVertical === 'RETAILER') ? (
          <Card className="p-5 mb-4">
            <Text className="text-base font-bold text-text mb-1">Product library</Text>
            <Text className="text-xs text-muted mb-3">
              Items is your shop’s master list. Add from suggested products or create your
              own item, then receive quantities separately from vendors.
            </Text>
            <Button label="Open items" variant="accent" size="sm" onPress={() => router.push('/inventory/materials' as never)} />
          </Card>
        ) : null}
        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">Multi-unit</Text>
          <Text className="text-xs text-muted mb-3">
            Off by default. When on, items can have alternate units (e.g. bag = 50 kg). Stock
            always moves in the base unit; sell/buy qty converts using the factor you set.
          </Text>
          <Select
            label="Multi-unit mode"
            value={multiUnitEnabled ? 'on' : 'off'}
            onChange={(v) => v && setMultiUnitEnabled(v === 'on')}
            options={[
              { title: 'Off (single unit)', value: 'off' },
              { title: 'On (alternate units)', value: 'on' },
            ]}
            disabled={user?.role !== 'OWNER'}
          />
          {user?.role === 'OWNER' ? (
            <View className="mt-3">
              <Button
                label="Save multi-unit setting"
                variant="secondary"
                size="sm"
                loading={updateCompany.isPending}
                onPress={() =>
                  void run(async () => {
                    try {
                      await updateCompany.mutateAsync({ multiUnitEnabled });
                      toast.success(multiUnitEnabled ? 'Multi-unit enabled' : 'Multi-unit disabled');
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : 'Could not save');
                    }
                  })
                }
              />
            </View>
          ) : null}

          <Text className="text-sm font-semibold text-text mt-4 mb-1">Shop units</Text>
          <Text className="text-xs text-muted mb-2">
            Custom unit names for this shop. Used as the base unit on items
            {multiUnitEnabled ? ' and for alternate units' : ''}.
          </Text>
          <View className="flex-row gap-2 mb-2">
            <View className="flex-1">
              <Input
                label="New unit"
                value={newUnitName}
                onChangeText={setNewUnitName}
                placeholder="e.g. carton"
                autoCapitalize="none"
              />
            </View>
            <View className="justify-end pb-1">
              <Button
                label="Add"
                size="sm"
                variant="secondary"
                disabled={!newUnitName.trim() || user?.role === 'AUDITOR'}
                loading={createUnit.isPending}
                onPress={() =>
                  void run(async () => {
                    try {
                      await createUnit.mutateAsync({ name: newUnitName.trim() });
                      setNewUnitName('');
                      toast.success('Unit added');
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : 'Could not add unit');
                    }
                  })
                }
              />
            </View>
          </View>
          {(companyUnits ?? [])
            .filter((u: { isActive: boolean }) => u.isActive)
            .map((u: { id: string; name: string }) => (
              <View
                key={u.id}
                className="flex-row items-center justify-between py-2 border-b border-border/60"
              >
                <Text className="text-sm text-text">{u.name}</Text>
                {user?.role === 'OWNER' || user?.role === 'INVENTORY_MANAGER' ? (
                  <Pressable
                    onPress={() =>
                      void run(async () => {
                        try {
                          await deactivateUnit.mutateAsync(u.id);
                          toast.success(`Removed ${u.name}`);
                        } catch (e) {
                          toast.error(e instanceof Error ? e.message : 'Could not remove');
                        }
                      })
                    }
                  >
                    <Text className="text-xs font-semibold text-danger">Remove</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
        </Card>

        {/* Credit limit policy (INVENTORY_HORIZONTAL_PLATFORM Phase 2.5) */}
        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">Credit limit policy</Text>
          <Text className="text-xs text-muted mb-3">
            When a customer’s open invoices plus a new invoice exceed their credit limit: allow,
            warn (toast), or block the invoice.
          </Text>
          <Select
            label="Policy"
            value={creditPolicy}
            onChange={(v) => v && setCreditPolicy(v as 'ALLOW' | 'WARN' | 'BLOCK')}
            options={[
              { title: 'Allow (no check)', value: 'ALLOW' },
              { title: 'Warn (default)', value: 'WARN' },
              { title: 'Block over-limit invoices', value: 'BLOCK' },
            ]}
            disabled={user?.role !== 'OWNER'}
          />
          {user?.role === 'OWNER' ? (
            <View className="mt-3">
              <Button
                label="Save credit policy"
                variant="secondary"
                size="sm"
                loading={updateCompany.isPending}
                onPress={saveCreditPolicy}
              />
            </View>
          ) : null}
        </Card>
        {/* PO approval thresholds (INVENTORY_HORIZONTAL_PLATFORM Phase 4.4) */}
        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">Purchase order approvals</Text>
          <Text className="text-xs text-muted mb-3">
            Inventory purchase orders are auto-approved below the first threshold, need a manager's
            approval in the middle band, and only the owner can approve above the second threshold.
            Set both to 0 to keep every PO auto-approved.
          </Text>
          <View className="flex-row flex-wrap gap-3">
            <View className="flex-1 min-w-[140px]">
              <Input
                label="Auto-approve below (₹)"
                value={poAutoApproveBelow}
                onChangeText={setPoAutoApproveBelow}
                keyboardType="numeric"
                placeholder="e.g. 10000"
              />
            </View>
            <View className="flex-1 min-w-[140px]">
              <Input
                label="Owner approval above (₹)"
                value={poOwnerApproveAbove}
                onChangeText={setPoOwnerApproveAbove}
                keyboardType="numeric"
                placeholder="e.g. 100000"
              />
            </View>
          </View>
          {user?.role === 'OWNER' ? (
            <View className="mt-1">
              <Button
                label="Save thresholds"
                variant="secondary"
                size="sm"
                loading={updateCompany.isPending}
                onPress={savePoApproval}
              />
            </View>
          ) : null}
        </Card>
        {/* Team */}
        <Card className="p-5 mb-4">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-base font-bold text-text">Team</Text>
            <Button label="Invite" variant="accent" size="sm" onPress={() => setInviteOpen(true)} />
          </View>
          {users ? (
            users.map((u: { id: string; name: string; email: string; phone?: string | null; role: string }) => (
              <View
                key={u.id}
                className="flex-row items-center justify-between py-2 border-b border-border/60"
              >
                <View className="flex-1 min-w-0 mr-2">
                  <Text className="text-sm font-semibold text-text" numberOfLines={1}>
                    {u.name}
                  </Text>
                  <Text className="text-xs text-muted">{u.phone || u.email}</Text>
                </View>
                <View className="flex-row items-center gap-2">
                  <Badge label={String(u.role)} />
                  {u.role === 'AUDITOR' && user?.role === 'OWNER' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Remove"
                      onPress={() =>
                        void run(async () => {
                          try {
                            await revokeAuditor.mutateAsync(u.id);
                            toast.success('Auditor removed from this shop');
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : 'Could not remove auditor');
                          }
                        })
                      }
                    />
                  ) : null}
                </View>
              </View>
            ))
          ) : (
            <LoadingSkeleton className="rounded-lg h-10" />
          )}
          <View className="mt-4 pt-4 border-t border-border/60">
            <Text className="text-sm font-bold text-text mb-2">Pending invites</Text>
            {invites && invites.length > 0 ? (
              invites.map((inv: { id: string; name?: string | null; email?: string | null; phone?: string | null; role: string }) => (
                <View
                  key={inv.id}
                  className="flex-row items-center justify-between py-2 border-b border-border/60"
                >
                  <View className="flex-1 min-w-0 mr-2">
                    <Text className="text-sm text-text" numberOfLines={1}>
                      {inv.name || inv.phone || inv.email || 'Pending invite'}
                    </Text>
                    <Text className="text-xs text-muted">
                      {[inv.role, inv.phone || inv.email].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Revoke"
                    onPress={() =>
                      void run(async () => {
                        try {
                          await revokeInvite.mutateAsync(inv.id);
                          toast.success('Invite revoked');
                        } catch (e) {
                          toast.error(e instanceof Error ? e.message : 'Could not revoke invite');
                        }
                      })
                    }
                  />
                </View>
              ))
            ) : (
              <Text className="text-sm text-muted">No pending invites.</Text>
            )}
          </View>
        </Card>

        {/* GST handoff packs for auditors */}
        {canManageGstPacks && (
          <Card className="p-5 mb-4">
            <Text className="text-base font-bold text-text mb-1">GST packs for auditor</Text>
            <Text className="text-xs text-muted mb-3">
              Review draft → set opening cash/bank → send. Auditors only see sent packs. Clear
              removes a pack from owner and auditor views (useful for re-testing).
            </Text>
            {(() => {
              const now = new Date();
              const start =
                packCadence === 'QUARTERLY'
                  ? new Date(Date.UTC(now.getUTCFullYear(), Math.floor((now.getUTCMonth() - 1) / 3) * 3, 1))
                  : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
              const end =
                packCadence === 'QUARTERLY'
                  ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 0))
                  : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
              const ps = start.toISOString().slice(0, 10);
              const pe = end.toISOString().slice(0, 10);
              const covered = (gstPacks ?? []).some(
                (p: { periodStart: string; periodEnd: string; status: string }) =>
                  p.periodStart === ps &&
                  p.periodEnd === pe &&
                  (p.status === 'SENT' || p.status === 'IN_PROGRESS' || p.status === 'FILED'),
              );
              if (covered || now.getUTCDate() < Number(packDay || 5)) return null;
              return (
                <View className="mb-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2">
                  <Text className="text-xs text-text font-semibold">
                    Pack due for {ps} → {pe}
                  </Text>
                  <Text className="text-[11px] text-muted mt-0.5 mb-2">
                    Cadence day has passed and no sent pack covers the last period.
                  </Text>
                  <Button
                    size="sm"
                    label="Fill last period"
                    variant="secondary"
                    onPress={() => {
                      setPackStart(ps);
                      setPackEnd(pe);
                    }}
                  />
                </View>
              );
            })()}
            {user?.role === 'OWNER' ? (
              <>
                <Select
                  label="Send cadence"
                  value={packCadence}
                  onChange={(v) => v && setPackCadence(v as 'MONTHLY' | 'QUARTERLY')}
                  options={[
                    { title: 'Monthly', value: 'MONTHLY' },
                    { title: 'Quarterly', value: 'QUARTERLY' },
                  ]}
                />
                <View className="h-2" />
                <Input
                  label="Preferred send day (1–28)"
                  value={packDay}
                  onChangeText={setPackDay}
                  keyboardType="number-pad"
                  placeholder="5"
                />
                <View className="h-2" />
                <Button
                  label="Save cadence"
                  size="sm"
                  variant="secondary"
                  loading={updateCompany.isPending}
                  onPress={() =>
                    void run(async () => {
                      const day = Math.min(28, Math.max(1, Number(packDay) || 5));
                      try {
                        await updateCompany.mutateAsync({
                          auditorPackCadence: packCadence,
                          auditorPackDay: day,
                        });
                        setPackDay(String(day));
                        toast.success('Auditor pack cadence saved');
                      } catch (e) {
                        toast.error(e instanceof Error ? e.message : 'Could not save cadence');
                      }
                    })
                  }
                />
                <View className="h-3" />
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: auditorIncludeNonGst }}
                  onPress={() => setAuditorIncludeNonGst((v) => !v)}
                  className="flex-row items-start gap-3 rounded-lg border border-border bg-surface px-3 py-3"
                >
                  <View
                    className={`mt-0.5 h-5 w-5 rounded border items-center justify-center ${
                      auditorIncludeNonGst ? 'bg-primary border-primary' : 'border-border bg-card'
                    }`}
                  >
                    {auditorIncludeNonGst ? (
                      <Text className="text-white text-xs font-bold">✓</Text>
                    ) : null}
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-text">
                      Include Non-GST (Bill of Supply) invoices in auditor packs
                    </Text>
                    <Text className="text-[11px] text-muted mt-0.5">
                      Off by default — packs only list GST (INV-) invoices. GSTR-1 export stays
                      GST-only even when this is on.
                    </Text>
                  </View>
                </Pressable>
                <View className="h-2" />
                <Button
                  label="Save pack inclusion"
                  size="sm"
                  variant="secondary"
                  loading={updateCompany.isPending}
                  onPress={() =>
                    void run(async () => {
                      try {
                        await updateCompany.mutateAsync({ auditorIncludeNonGst });
                        toast.success(
                          auditorIncludeNonGst
                            ? 'Non-GST invoices will appear in auditor packs'
                            : 'Auditor packs stay GST-only',
                        );
                      } catch (e) {
                        toast.error(e instanceof Error ? e.message : 'Could not save');
                      }
                    })
                  }
                />
                <View className="h-4" />
              </>
            ) : null}
            <View className="flex-row flex-wrap gap-2 mb-3">
              <Button
                size="sm"
                variant="secondary"
                label="Last month"
                onPress={() => {
                  const now = new Date();
                  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
                  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
                  setPackStart(start.toISOString().slice(0, 10));
                  setPackEnd(end.toISOString().slice(0, 10));
                }}
              />
              <Button
                size="sm"
                variant="secondary"
                label="This quarter"
                onPress={() => {
                  const now = new Date();
                  const q = Math.floor(now.getUTCMonth() / 3) * 3;
                  const start = new Date(Date.UTC(now.getUTCFullYear(), q, 1));
                  const end = new Date(Date.UTC(now.getUTCFullYear(), q + 3, 0));
                  setPackStart(start.toISOString().slice(0, 10));
                  setPackEnd(end.toISOString().slice(0, 10));
                }}
              />
            </View>
            <Input
              label="Period start"
              value={packStart}
              onChangeText={setPackStart}
              placeholder="2026-10-01"
            />
            <View className="h-2" />
            <Input
              label="Period end"
              value={packEnd}
              onChangeText={setPackEnd}
              placeholder="2026-10-31"
            />
            <View className="h-2" />
            <Input
              label="Label (optional)"
              value={packLabel}
              onChangeText={setPackLabel}
              placeholder="Oct 2026 GST"
            />
            <View className="h-3" />
            <Button
              label="Create draft pack"
              size="sm"
              onPress={() =>
                void run(async () => {
                  try {
                    const created = await createGstPack.mutateAsync({
                      periodStart: packStart.trim(),
                      periodEnd: packEnd.trim(),
                      label: packLabel.trim() || undefined,
                    });
                    toast.success('Draft pack created — review before sending');
                    setPackStart('');
                    setPackEnd('');
                    setPackLabel('');
                    router.push(`/inventory/auditor/${created.id}?mode=owner`);
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Could not create pack');
                  }
                })
              }
            />
            <View className="h-3" />
            {(gstPacks ?? []).length === 0 ? (
              <Text className="text-xs text-muted">No packs yet. Create one for last month to get started.</Text>
            ) : (
              <>
                {(gstPacks ?? []).map((p: { id: string; label: string; periodStart: string; periodEnd: string; status: string }) => (
                  <View
                    key={p.id}
                    className="py-3 border-b border-border/60 gap-2"
                  >
                    <View className="flex-row items-start justify-between gap-2">
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-semibold text-text">{p.label}</Text>
                        <Text className="text-xs text-muted">
                          {p.periodStart} → {p.periodEnd} · {p.status}
                        </Text>
                      </View>
                      <Badge label={p.status} />
                    </View>
                    <View className="flex-row flex-wrap items-center gap-2">
                      {p.status === 'DRAFT' ? (
                        <Button
                          size="sm"
                          label="Review"
                          onPress={() => router.push(`/inventory/auditor/${p.id}?mode=owner`)}
                        />
                      ) : (
                        <>
                          <OverflowMenu
                            label="GSTR-1"
                            trigger="button"
                            title="Download GSTR-1"
                            accessibilityLabel="Download GSTR-1"
                            items={[
                              {
                                key: 'xlsx',
                                label: 'Download as Excel',
                                icon: 'document-outline',
                                onPress: () =>
                                  void downloadGstPackExport(p.id, 'xlsx', { asOwner: true }),
                              },
                              {
                                key: 'json',
                                label: 'Download as JSON',
                                icon: 'code-slash-outline',
                                onPress: () =>
                                  void downloadGstPackExport(p.id, 'gstr1-json', { asOwner: true }),
                              },
                            ]}
                          />
                          <OverflowMenu
                            title="Downloads"
                            accessibilityLabel="More pack downloads"
                            trigger="outline"
                            items={[
                              {
                                key: 'books',
                                label: 'Books Excel',
                                icon: 'folder-outline',
                                onPress: () =>
                                  void downloadGstPackExport(p.id, 'books-xlsx', { asOwner: true }),
                              },
                              {
                                key: 'csv',
                                label: 'Offline CSV zip',
                                icon: 'archive-outline',
                                onPress: () =>
                                  void downloadGstPackExport(p.id, 'csv', { asOwner: true }),
                              },
                            ]}
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            label="Open"
                            onPress={() => router.push(`/inventory/auditor/${p.id}?mode=owner`)}
                          />
                        </>
                      )}
                    </View>
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Clear pack"
                      fullWidth
                      onPress={() =>
                        confirmClearPack(
                          `Remove “${p.label}” (${p.status}) from owner and auditor views?`,
                          () => void run(() => clearGstPack(p.id)),
                        )
                      }
                    />
                  </View>
                ))}
                {(gstPacks ?? []).length > 1 ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Clear all packs"
                    fullWidth
                    onPress={() =>
                      confirmClearPack(
                        `Remove all ${(gstPacks ?? []).length} GST packs from owner and auditor views?`,
                        () =>
                          void run(async () => {
                            for (const p of gstPacks ?? []) {
                              await clearGstPack(p.id);
                            }
                          }),
                      )
                    }
                  />
                ) : null}
              </>
            )}
          </Card>
        )}

        {/* Company + logo (shown top-right on Tax Invoice PDFs) */}
        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-2">Company</Text>
          <View className="flex-row items-center gap-4 mb-3">
            <CompanyLogo
              name={company?.name ?? user?.companyName ?? 'Company'}
              logoUrl={company?.logoDisplayUrl ?? null}
              size={80}
            />
            <View className="flex-1 min-w-0">
              <Text className="text-sm text-text" numberOfLines={2}>
                {company?.name ?? user?.companyName}
              </Text>
              <Text className="text-xs text-muted mt-1">State: {company?.state ?? '-'}</Text>
              <Text className="text-[11px] text-muted mt-2">
                Logo appears on the top-right of Tax Invoice PDFs.
              </Text>
            </View>
          </View>
          {canEditLogo ? (
            <View className="flex-row flex-wrap gap-2 mb-4">
              <Button
                label={company?.logoDisplayUrl ? 'Change logo' : 'Upload logo'}
                variant="secondary"
                size="sm"
                loading={uploadLogo.isPending || updateCompany.isPending}
                onPress={() => void pickAndUploadLogo()}
              />
              {company?.logoDisplayUrl || company?.logoUrl ? (
                <Button
                  label="Remove"
                  variant="ghost"
                  size="sm"
                  loading={updateCompany.isPending}
                  onPress={() => void clearLogo()}
                />
              ) : null}
            </View>
          ) : null}
          <Input
            label="GSTIN"
            value={gstin}
            onChangeText={(v) => setGstin(v.toUpperCase())}
            autoCapitalize="characters"
            maxLength={15}
            editable={canEditLogo}
            error={gstLiveError}
            helper="15 characters. Leave blank if you do not have one yet."
          />
          <Input
            label="PAN"
            value={pan}
            onChangeText={(v) => setPan(v.toUpperCase())}
            autoCapitalize="characters"
            maxLength={10}
            editable={canEditLogo}
            error={panLiveError}
            helper="10 characters. Leave blank if you do not have one yet."
          />
          {canEditLogo ? (
            <View className="mt-3">
              <Button
                label="Save GSTIN & PAN"
                variant="secondary"
                size="sm"
                loading={updateCompany.isPending}
                onPress={() => void saveTaxIds()}
              />
            </View>
          ) : null}
        </Card>

        <Card className="p-5 mb-4">
          <Text className="text-base font-bold text-text mb-1">Invoice / bank details</Text>
          <Text className="text-xs text-muted mb-3">
            Shown on Tax Invoice PDFs only when filled. Leave blank to hide that row.
          </Text>
          <Input label="Company phone (optional)" value={companyPhone} onChangeText={setCompanyPhone} />
          <View className="h-2" />
          <Input label="Company email (optional)" value={companyEmail} onChangeText={setCompanyEmail} autoCapitalize="none" />
          <View className="h-2" />
          <Input label="FSSAI licence no (optional)" value={fssaiLicenceNo} onChangeText={setFssaiLicenceNo} />
          <View className="h-2" />
          <Input label="Account no (optional)" value={bankAccountNo} onChangeText={setBankAccountNo} />
          <View className="h-2" />
          <Input label="Beneficiary name (optional)" value={bankBeneficiaryName} onChangeText={setBankBeneficiaryName} />
          <View className="h-2" />
          <Input label="Bank name (optional)" value={bankName} onChangeText={setBankName} />
          <View className="h-2" />
          <Input label="Branch (optional)" value={bankBranch} onChangeText={setBankBranch} />
          <View className="h-2" />
          <Input label="IFSC (optional)" value={bankIfsc} onChangeText={setBankIfsc} autoCapitalize="characters" />
          <View className="mt-3">
            <Button
              label="Save invoice details"
              variant="secondary"
              loading={updateReportSettings.isPending}
              onPress={() => {
                void run(async () => {
                  await updateReportSettings.mutateAsync({
                    bankAccountNo: bankAccountNo.trim() || null,
                    bankBeneficiaryName: bankBeneficiaryName.trim() || null,
                    bankName: bankName.trim() || null,
                    bankBranch: bankBranch.trim() || null,
                    bankIfsc: bankIfsc.trim() || null,
                    companyPhone: companyPhone.trim() || null,
                    companyEmail: companyEmail.trim() || null,
                    fssaiLicenceNo: fssaiLicenceNo.trim() || null,
                  });
                  toast.success('Invoice details saved');
                });
              }}
            />
          </View>
        </Card>

        {!enterpriseIm &&
        ((company?.inventoryVertical ?? user?.inventoryVertical) === 'WHOLESALER' ||
          (company?.inventoryVertical ?? user?.inventoryVertical) === 'MANUFACTURER') ? (
          <Card className="p-5 mb-4">
            <Text className="text-base font-bold text-text mb-1">B2B trade discounts</Text>
            <Text className="text-xs text-muted mb-3">
              Default % off MRP for role-based pricing
              {(company?.inventoryVertical ?? user?.inventoryVertical) === 'MANUFACTURER'
                ? ' and buyer app catalog'
                : ''}
              . Per-party override wins; explicit price-list rates win over both.
            </Text>
            <Input
              label="Distributor discount %"
              value={distributorDiscountPct}
              onChangeText={setDistributorDiscountPct}
              keyboardType="decimal-pad"
            />
            <View className="h-2" />
            <Input
              label="Customer discount %"
              value={customerDiscountPct}
              onChangeText={setCustomerDiscountPct}
              keyboardType="decimal-pad"
            />
            {user?.role === 'OWNER' || user?.role === 'INVENTORY_MANAGER' ? (
              <View className="mt-3">
                <Button
                  label="Save trade discounts"
                  variant="secondary"
                  loading={updateReportSettings.isPending}
                  onPress={() => {
                    void run(async () => {
                      const d = Number(distributorDiscountPct);
                      const c = Number(customerDiscountPct);
                      if (
                        !Number.isFinite(d) ||
                        d < 0 ||
                        d > 100 ||
                        !Number.isFinite(c) ||
                        c < 0 ||
                        c > 100
                      ) {
                        toast.error('Enter discount % between 0 and 100');
                        return;
                      }
                      await updateReportSettings.mutateAsync({
                        distributorDiscountPct: d,
                        customerDiscountPct: c,
                      });
                      toast.success('Trade discounts saved');
                    });
                  }}
                />
              </View>
            ) : null}
          </Card>
        ) : null}

        {enterpriseIm ? (
          <Card className="p-5 mb-4">
            <Text className="text-base font-bold text-text mb-1">Product Alias Intelligence</Text>
            <Text className="text-xs text-muted mb-3">
              Monitor learned customer product names, approve company-wide synonyms, and review matching history.
            </Text>
            <Button
              label="Open alias intelligence"
              variant="secondary"
              size="sm"
              onPress={() => router.push('/inventory/product-aliases' as never)}
            />
          </Card>
        ) : null}

        {enterpriseIm ? (
          <Card className="p-5 mb-4">
            <Text className="text-base font-bold text-text mb-1">Fleet & lorries</Text>
            <Text className="text-xs text-muted mb-3">
              Register own vehicles and standing-hire lorries. Dispatch picks from this list and warns when the
              same lorry is double-booked.
            </Text>
            <Button
              label="Manage fleet"
              variant="secondary"
              size="sm"
              onPress={() => router.push('/inventory/fleet' as never)}
            />
          </Card>
        ) : null}

        <InboundChannelsCard isOwner={user?.role === 'OWNER'} />

        {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 6): analytics reports entry. */}
        <Card className="p-5 mb-4">
          <Text className="text-sm font-bold text-text mb-1">Reports & analytics</Text>
          <Text className="text-xs text-muted mb-3">
            Dead/slow stock, per-warehouse value, sales margins (revenue − WAC) and last buy price vs
            current WAC.
          </Text>
          <Button label="Open reports" variant="secondary" onPress={() => router.push('/inventory/reports' as never)} />
        </Card>

        <Card className="p-5 mb-6">
          <Text className="text-sm font-bold text-text mb-1">Tally</Text>
          <Text className="text-xs text-muted mb-3">
            Exporting to Tally generates a Tally Prime XML of your sales + purchase vouchers
            against your store ledger. This is the only data export in the inventory product -
            it is not a full data backup.
          </Text>
          <Button
            label="Export to Tally (XML)"
            variant="secondary"
            onPress={() => {
              if (user?.defaultProjectId) void downloadTallyXml(user.defaultProjectId);
            }}
          />
        </Card>

        <Button label="Log out" variant="danger" onPress={() => void logout()} fullWidth />
      </ScrollView>

      <InviteModal
        open={inviteOpen}
        canInviteOwner={user?.role === 'OWNER'}
        onClose={() => setInviteOpen(false)}
        onSubmit={async (input) => {
          await run(async () => {
            await createInvite.mutateAsync(input);
            toast.success('Invite ready. They can Sign in with this mobile and OTP to join this shop.');
            setInviteOpen(false);
          });
        }}
      />
    </View>
  );
}


function digitsIndiaMobile(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length > 10) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.replace(/^0+/, '');
  return digits.slice(0, 10);
}

function InviteModal({
  open,
  canInviteOwner,
  onClose,
  onSubmit,
}: {
  open: boolean;
  canInviteOwner: boolean;
  onClose: () => void;
  onSubmit: (input: { name?: string; phone: string; role: string }) => Promise<void>;
}) {
  const { isDesktop } = useViewport();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('INVENTORY_MANAGER');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    const parsed = phoneSchema.safeParse(phone);
    if (!parsed.success) {
      setError('Enter a 10-digit Indian mobile number.');
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        name: name.trim() || undefined,
        phone: parsed.data,
        role: canInviteOwner
          ? role
          : role === 'AUDITOR'
            ? 'AUDITOR'
            : 'INVENTORY_MANAGER',
      });
      setName('');
      setPhone('');
      setRole('INVENTORY_MANAGER');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to send invite');
    } finally {
      setSaving(false);
    }
  };

  const roleOptions = canInviteOwner
    ? [
        { title: 'Inventory Manager', value: 'INVENTORY_MANAGER' },
        { title: 'Auditor', value: 'AUDITOR' },
        { title: 'Owner / MD', value: 'OWNER' },
      ]
    : [
        { title: 'Inventory Manager', value: 'INVENTORY_MANAGER' },
        { title: 'Auditor', value: 'AUDITOR' },
      ];

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 items-center justify-center p-4" onPress={onClose}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`bg-card rounded-2xl w-full ${isDesktop ? 'max-w-lg' : ''}`}
        >
          <View className="px-5 pt-4 pb-3 border-b border-border flex-row items-center justify-between">
            <Text className="text-base font-bold text-text">Invite team member</Text>
            <Pressable onPress={onClose} className="p-1">
              <Text className="text-muted text-xl">×</Text>
            </Pressable>
          </View>
          <View className="p-5">
            <Text className="text-xs text-muted mb-3">
              {canInviteOwner
                ? 'Invite an owner, inventory manager, or auditor by mobile. They Sign in with this number and OTP and join this shop directly — no email.'
                : 'Invite an inventory manager or auditor by mobile. They Sign in with this number and OTP and join this shop directly — no email.'}
            </Text>
            <Input
              label="Name (optional)"
              value={name}
              onChangeText={setName}
              placeholder="Hari Reddy"
            />
            <View className="h-3" />
            <Input
              label="Mobile number"
              value={phone}
              onChangeText={(v) => setPhone(digitsIndiaMobile(v))}
              keyboardType="phone-pad"
              placeholder="9876543210"
              maxLength={10}
              leftIcon={
                <Text className="text-sm font-semibold text-text pr-2 mr-2 border-r border-border">
                  +91
                </Text>
              }
              helper="10-digit Indian mobile number"
            />
            <View className="h-3" />
            <Select
              label="Role"
              value={role}
              onChange={(v) => v && setRole(v)}
              options={roleOptions}
            />
            {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
            <View className="h-4" />
            <Button label="Send invite" onPress={submit} loading={saving} fullWidth />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function InboundChannelsCard({ isOwner }: { isOwner: boolean }) {
  const router = useRouter();
  const { busy, run } = useBusy();
  const wa = useWhatsAppBridgeStatus(true);
  const requestQr = useRequestWhatsAppQr();
  const disconnectWa = useDisconnectWhatsApp();
  const emailQ = useEmailInboxSettings(isOwner);
  const saveEmail = useSaveEmailInboxSettings();
  const testEmail = useTestEmailInbox();
  const skipEmailHistory = useSkipEmailInboxHistory();
  const stopEmailInbox = useStopEmailInbox();
  const emailIngestActive = emailQ.data?.configured && emailQ.data.enabled !== false;

  const [host, setHost] = useState('');
  const [port, setPort] = useState('993');
  const [userName, setUserName] = useState('');
  const [password, setPassword] = useState('');
  const [folder, setFolder] = useState('INBOX');

  const waStatus = wa.data?.status ?? 'DISCONNECTED';
  const waSessionActive = wa.data?.enabled !== false && waStatus !== 'DISCONNECTED';
  const showWaQr =
    waSessionActive && Boolean(wa.data?.qr) && (waStatus === 'QR' || waStatus === 'CONNECTING');
  const showWaDisconnect =
    waSessionActive &&
    (waStatus === 'CONNECTED' ||
      waStatus === 'RECONNECTING' ||
      waStatus === 'CONNECTING' ||
      (waStatus === 'QR' && showWaQr));

  const waReconnectingLong = (() => {
    if (waStatus !== 'RECONNECTING' && waStatus !== 'CONNECTING') return false;
    const since = wa.data?.connectingSince;
    if (!since) return false;
    const t = Date.parse(since);
    return Number.isFinite(t) && Date.now() - t > 60_000;
  })();

  useEffect(() => {
    const s = emailQ.data;
    if (!s) return;
    setHost(s.host || '');
    setPort(String(s.port || 993));
    setUserName(s.user || '');
    setPassword(s.password || '');
    setFolder(s.folder || 'INBOX');
  }, [emailQ.data]);

  return (
    <Card className="p-5 mb-4">
      <BusyOverlay visible={busy} />
      <Text className="text-base font-bold text-text mb-1">Customer PO channels</Text>
      <Text className="text-xs text-muted mb-3">
        WhatsApp and email POs flow into PO inbox with uploads. Map catalog lines there, then confirm as sales
        orders.
      </Text>
      <Button
        label="Open PO inbox"
        variant="secondary"
        size="sm"
        onPress={() => router.push('/inventory/inbound-orders' as never)}
      />

      <View className="h-4" />
      <Text className="text-sm font-semibold text-text mb-1">WhatsApp (linked device)</Text>
      <Text className="text-[11px] text-muted mb-2">
        {wa.data?.disclaimer ||
          'Unofficial bridge (like WhatsApp Web). Against Meta ToS; sessions can drop. Upload remains the reliable fallback.'}
      </Text>
      <Text className="text-xs text-text mb-2">
        Status: {waStatus === 'DISCONNECTED' && !wa.data ? '…' : waStatus}
        {wa.data?.phone ? ` · ${wa.data.phone}` : ''}
      </Text>
      {waStatus === 'RECONNECTING' || waStatus === 'CONNECTING' || (waStatus === 'QR' && !showWaQr) ? (
        <Text className="text-[11px] text-muted mb-2">
          {waReconnectingLong
            ? 'Still reconnecting after a minute — tap Retry connect below. If it keeps failing, Disconnect here and remove the device under WhatsApp → Linked devices, then Connect and scan QR again.'
            : 'Finishing link with WhatsApp… this is normal after scanning QR. Status should become CONNECTED within about a minute.'}
        </Text>
      ) : null}
      {waStatus === 'CONNECTED' ? (
        <Text className="text-[11px] text-muted mb-2">
          Linked. Customer PO chats to this number appear in the PO inbox for a catalog check.
        </Text>
      ) : null}
      {showWaQr ? (
        <View className="mb-3 items-center">
          <Text className="text-[11px] text-muted mb-2 self-start">
            Scan in WhatsApp → Linked devices → Link a device
          </Text>
          <View className="bg-white p-3 rounded-xl border border-border">
            <QRCode value={wa.data.qr} size={220} bgColor="#FFFFFF" fgColor="#111111" />
          </View>
          <Text className="text-[10px] text-muted mt-2 text-center">
            After scan, WhatsApp briefly restarts the link (code 515) — wait for CONNECTED
          </Text>
        </View>
      ) : null}
      {wa.data?.lastError ? <Text className="text-xs text-danger mb-2">{wa.data.lastError}</Text> : null}
      {isOwner ? (
        <View className="flex-row gap-2 flex-wrap">
          {waSessionActive &&
          waStatus !== 'CONNECTED' &&
          waStatus !== 'CONNECTING' &&
          waStatus !== 'RECONNECTING' ? (
            <Button
              label={showWaQr ? 'Refresh QR' : 'Connect / show QR'}
              variant="accent"
              size="sm"
              onPress={() => {
                void run(async () => {
                  await requestQr.mutateAsync();
                  toast.success('WhatsApp bridge starting — wait for QR or CONNECTED');
                });
              }}
            />
          ) : null}
          {!waSessionActive ? (
            <Button
              label="Connect / show QR"
              variant="accent"
              size="sm"
              onPress={() => {
                void run(async () => {
                  await requestQr.mutateAsync();
                  toast.success('WhatsApp bridge starting — wait for QR or CONNECTED');
                });
              }}
            />
          ) : null}
          {waSessionActive && (waStatus === 'RECONNECTING' || waStatus === 'CONNECTING') ? (
            <Button
              label="Retry connect"
              variant="secondary"
              size="sm"
              onPress={() => {
                void run(async () => {
                  await requestQr.mutateAsync();
                  toast.success('Retrying WhatsApp link…');
                });
              }}
            />
          ) : null}
          {showWaDisconnect ? (
            <Button
              label={waStatus === 'QR' ? 'Cancel pairing' : 'Disconnect'}
              variant="secondary"
              size="sm"
              onPress={() => {
                void run(async () => {
                  try {
                    await disconnectWa.mutateAsync();
                    toast.success('WhatsApp disconnected');
                  } catch (e) {
                    const msg = e instanceof Error ? e.message : 'Could not disconnect';
                    toast.error(msg);
                  }
                });
              }}
            />
          ) : null}
        </View>
      ) : null}

      <View className="h-4" />
      <Text className="text-sm font-semibold text-text mb-1">Order email (IMAP)</Text>
      {emailQ.data?.configured ? (
        <Text className={`text-xs mb-2 ${emailIngestActive ? 'text-success' : 'text-muted'}`}>
          {emailIngestActive ? 'Gmail ingest is on (polls about every minute).' : 'Gmail ingest is stopped.'}
        </Text>
      ) : null}
      {!isOwner ? (
        <Text className="text-xs text-muted">Only the owner can configure the inbox.</Text>
      ) : (
        <>
          <Input label="IMAP host" value={host} onChangeText={setHost} placeholder="imap.gmail.com" />
          <View className="h-2" />
          <Input label="Port" value={port} onChangeText={setPort} keyboardType="number-pad" />
          <View className="h-2" />
          <Input label="Username" value={userName} onChangeText={setUserName} autoCapitalize="none" />
          <View className="h-2" />
          <Input label="Password / app password" value={password} onChangeText={setPassword} secureTextEntry />
          <View className="h-2" />
          <Input label="Folder" value={folder} onChangeText={setFolder} />
          {emailQ.data?.lastError ? (
            <Text className="text-xs text-danger mt-2">{emailQ.data.lastError}</Text>
          ) : null}
          {emailQ.data?.lastSyncAt ? (
            <Text className="text-[11px] text-muted mt-1">
              Last sync {new Date(emailQ.data.lastSyncAt).toLocaleString('en-IN')}
            </Text>
          ) : null}
          <View className="flex-row gap-2 flex-wrap mt-3">
            <Button
              label="Save inbox"
              variant="accent"
              size="sm"
              onPress={() => {
                void run(async () => {
                  await saveEmail.mutateAsync({
                    host: host.trim(),
                    port: Number(port) || 993,
                    secure: true,
                    user: userName.trim(),
                    password,
                    folder: folder.trim() || 'INBOX',
                    enabled: true,
                    ingestFromNow: true,
                  });
                  toast.success('Email inbox saved — only new mail will be ingested');
                });
              }}
            />
            <Button
              label="Test connection"
              variant="secondary"
              size="sm"
              onPress={() => {
                void run(async () => {
                  const res = await testEmail.mutateAsync();
                  toast.success(res.message);
                });
              }}
            />
            <Button
              label="Skip old mail"
              variant="secondary"
              size="sm"
              onPress={() => {
                void run(async () => {
                  const res = await skipEmailHistory.mutateAsync();
                  toast.success(res.message);
                });
              }}
            />
            {emailIngestActive ? (
              <Button
                label="Stop Gmail ingest"
                variant="secondary"
                size="sm"
                onPress={() => {
                  void run(async () => {
                    await stopEmailInbox.mutateAsync();
                    toast.success('Gmail ingest stopped — use Save inbox when you reconnect');
                  });
                }}
              />
            ) : null}
          </View>
        </>
      )}
    </Card>
  );
}

