/**
 * Product Alias Intelligence — enterprise IM administration.
 */
import React, { useState } from 'react';
import { View, Text, ScrollView, TextInput, Pressable, ActivityIndicator } from 'react-native';
import { Stack } from 'expo-router';
import { Card, LoadingSkeleton, EmptyState, toast } from '@/components/ui';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';
import { errorMessageFromUnknown } from '@/utils/validation-errors';
import {
  useApproveProductAlias,
  useProductAliasConflicts,
  useProductAliasDashboard,
  useProductAliasLearning,
  useProductAliasList,
  usePromoteProductAlias,
  useRejectProductAlias,
  type ProductAliasConflictBundle,
  type ProductAliasLearningEvent,
  type ProductAliasRow,
} from '@/services/product-aliases.queries';

type Tab = 'overview' | 'aliases' | 'review' | 'learning';

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <View className="flex-1 min-w-[140px] p-3 rounded-xl border border-border bg-card">
      <Text className="text-[10px] uppercase text-muted">{label}</Text>
      <Text className="text-xl font-bold text-text mt-1">{value}</Text>
    </View>
  );
}

type ConflictAlias = {
  id: string;
  displayDescription?: string | null;
  normalizedKey?: string;
  status: string;
  scope: string;
  resource?: { name: string; sku?: string | null };
  customer?: { name: string } | null;
};

function conflictRowLabel(row: ConflictAlias): string {
  return row.displayDescription ?? row.normalizedKey ?? row.id.slice(0, 8);
}

function learningLine(ev: ProductAliasLearningEvent): string {
  const bits = [
    ev.displayDescription,
    ev.masterProductName ? `→ ${ev.masterProductName}` : null,
    ev.customerName ? `(${ev.customerName})` : null,
  ].filter(Boolean);
  return bits.join(' ') || ev.eventType;
}

export default function ProductAliasesScreen() {
  const enterpriseIm = isEnterpriseImSurface();
  const [tab, setTab] = useState<Tab>('overview');
  const [q, setQ] = useState('');
  const [aliasPage, setAliasPage] = useState(1);
  const dashboard = useProductAliasDashboard(30);
  const list = useProductAliasList({ q: q.trim() || undefined, page: aliasPage, pageSize: 40 });
  const conflicts = useProductAliasConflicts();
  const learning = useProductAliasLearning(1);
  const approve = useApproveProductAlias();
  const reject = useRejectProductAlias();
  const promote = usePromoteProductAlias();

  const busy = approve.isPending || reject.isPending || promote.isPending;

  const onApprove = async (id: string) => {
    try {
      await approve.mutateAsync(id);
      toast.success('Company alias approved');
    } catch (e) {
      toast.error(errorMessageFromUnknown(e, 'Could not approve alias'));
    }
  };

  const onReject = async (id: string) => {
    try {
      await reject.mutateAsync(id);
      toast.info('Alias rejected');
    } catch (e) {
      toast.error(errorMessageFromUnknown(e, 'Could not reject alias'));
    }
  };

  const onPromote = async (aliasId: string) => {
    try {
      await promote.mutateAsync(aliasId);
      toast.success('Submitted for company-wide review');
    } catch (e) {
      toast.error(errorMessageFromUnknown(e, 'Could not promote alias'));
    }
  };

  if (!enterpriseIm) {
    return (
      <View className="p-4">
        <Text className="text-sm text-muted">Product Alias Intelligence is available on Enterprise IM.</Text>
      </View>
    );
  }

  const pending = (conflicts.data?.pendingReview ?? []) as ConflictAlias[];
  const specEvents = conflicts.data?.specConflictEvents ?? [];

  return (
    <ScrollView className="flex-1 bg-surface" contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Stack.Screen options={{ title: 'Product aliases' }} />
      <Text className="text-lg font-bold text-text mb-1">Product Alias Intelligence</Text>
      <Text className="text-xs text-muted mb-4">
        Verified customer descriptions mapped to master SKUs. Learned from PO corrections — shared with inbound
        matching and the assistant.
      </Text>

      <View className="flex-row flex-wrap gap-2 mb-4">
        {(['overview', 'aliases', 'review', 'learning'] as Tab[]).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            className={`px-3 py-2 rounded-xl border ${tab === t ? 'border-primary bg-primary/10' : 'border-border bg-card'}`}
          >
            <Text className={`text-xs font-semibold capitalize ${tab === t ? 'text-primary' : 'text-text'}`}>
              {t === 'learning' ? 'History' : t}
            </Text>
          </Pressable>
        ))}
      </View>

      {busy ? (
        <View className="flex-row items-center gap-2 mb-3">
          <ActivityIndicator size="small" />
          <Text className="text-xs text-muted">Updating…</Text>
        </View>
      ) : null}

      {tab === 'overview' ? (
        dashboard.isLoading ? (
          <LoadingSkeleton className="h-32 rounded-2xl" />
        ) : dashboard.data ? (
          <View className="flex-row flex-wrap gap-2">
            <Metric label="Verified aliases" value={dashboard.data.totalVerifiedAliases} />
            <Metric label="Customer-specific" value={dashboard.data.customerSpecificAliases} />
            <Metric label="Company-wide" value={dashboard.data.companyWideAliases} />
            <Metric label="Customers covered" value={dashboard.data.customersCovered} />
            <Metric label="Pending review" value={dashboard.data.pendingReviewAliases} />
            <Metric label="Deactivated" value={dashboard.data.deactivatedAliases} />
            <Metric label="Corrections (30d)" value={dashboard.data.correctionsInPeriod} />
            <Metric label="Spec conflicts (30d)" value={dashboard.data.conflictingMappings} />
          </View>
        ) : (
          <EmptyState title="No dashboard data" />
        )
      ) : null}

      {tab === 'aliases' ? (
        <>
          <TextInput
            value={q}
            onChangeText={(value) => {
              setQ(value);
              setAliasPage(1);
            }}
            placeholder="Search description or SKU…"
            className="border border-border rounded-xl px-3 py-2 mb-3 bg-card text-text"
          />
          {list.isLoading ? (
            <LoadingSkeleton className="h-48 rounded-2xl" />
          ) : list.data?.items.length ? (
            list.data.items.map((row: ProductAliasRow) => (
              <Card key={row.id} className="p-3 mb-2">
                <Text className="text-sm font-semibold text-text">{row.displayDescription}</Text>
                <Text className="text-xs text-muted mt-1">
                  → {row.masterProductName}
                  {row.masterSku ? ` (${row.masterSku})` : ''}
                </Text>
                <Text className="text-[10px] text-muted mt-1">
                  {row.scope === 'CUSTOMER' ? row.customerName ?? 'Customer' : 'Company-wide'} · {row.status} ·
                  used {row.usageCount}×
                </Text>
                {row.scope === 'CUSTOMER' && row.status === 'ACTIVE' ? (
                  <Pressable
                    onPress={() => onPromote(row.id)}
                    disabled={busy}
                    className="mt-2 self-start px-3 py-1.5 rounded-lg border border-primary"
                  >
                    <Text className="text-[11px] font-semibold text-primary">Promote company-wide</Text>
                  </Pressable>
                ) : null}
              </Card>
            ))
          ) : (
            <EmptyState title="No aliases yet — mappings appear after PO review" />
          )}
          {list.data ? (
            <View className="flex-row items-center justify-between mt-3">
              <Text className="text-xs text-muted">
                {list.data.total === 0
                  ? '0 aliases'
                  : `Showing ${(aliasPage - 1) * 40 + 1}–${Math.min(aliasPage * 40, list.data.total)} of ${list.data.total}`}
              </Text>
              <View className="flex-row gap-2">
                <Pressable
                  disabled={aliasPage <= 1}
                  onPress={() => setAliasPage((page) => Math.max(1, page - 1))}
                  className={`px-3 py-2 rounded-lg border border-border ${aliasPage <= 1 ? 'opacity-40' : ''}`}
                >
                  <Text className="text-xs text-text">Previous</Text>
                </Pressable>
                <Pressable
                  disabled={aliasPage * 40 >= list.data.total}
                  onPress={() => setAliasPage((page) => page + 1)}
                  className={`px-3 py-2 rounded-lg border border-border ${aliasPage * 40 >= list.data.total ? 'opacity-40' : ''}`}
                >
                  <Text className="text-xs text-text">Next</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </>
      ) : null}

      {tab === 'review' ? (
        conflicts.isLoading ? (
          <LoadingSkeleton className="h-48 rounded-2xl" />
        ) : (
          <>
            <Text className="text-sm font-semibold text-text mb-2">Pending company approval</Text>
            {pending.length ? (
              pending.map((row) => (
                <Card key={row.id} className="p-3 mb-2">
                  <Text className="text-sm font-semibold text-text">{conflictRowLabel(row)}</Text>
                  <Text className="text-xs text-muted mt-1">
                    → {row.resource?.name ?? 'Master SKU'}
                    {row.resource?.sku ? ` (${row.resource.sku})` : ''}
                  </Text>
                  <View className="flex-row flex-wrap gap-2 mt-2">
                    <Pressable
                      onPress={() => onApprove(row.id)}
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg bg-primary"
                    >
                      <Text className="text-[11px] font-semibold text-white">Approve</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => onReject(row.id)}
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg border border-border"
                    >
                      <Text className="text-[11px] font-semibold text-text">Reject</Text>
                    </Pressable>
                  </View>
                </Card>
              ))
            ) : (
              <EmptyState title="No aliases awaiting review" />
            )}

            <Text className="text-sm font-semibold text-text mb-2 mt-6">Recent specification conflicts</Text>
            {specEvents.length ? (
              specEvents.slice(0, 20).map((ev: ProductAliasConflictBundle['specConflictEvents'][number]) => (
                <Card key={ev.id} className="p-3 mb-2">
                  <Text className="text-xs font-semibold text-text">SPEC_CONFLICT</Text>
                  <Text className="text-[10px] text-muted mt-1">
                    {new Date(ev.createdAt).toLocaleString()}
                  </Text>
                  {ev.alias ? (
                    <Text className="text-xs text-text mt-1">
                      {conflictRowLabel(ev.alias as ConflictAlias)}
                    </Text>
                  ) : null}
                </Card>
              ))
            ) : (
              <EmptyState title="No recorded conflicts" />
            )}
          </>
        )
      ) : null}

      {tab === 'learning' ? (
        learning.isLoading ? (
          <LoadingSkeleton className="h-48 rounded-2xl" />
        ) : learning.data?.items?.length ? (
          learning.data.items.map((ev: ProductAliasLearningEvent) => (
            <Card key={ev.id} className="p-3 mb-2">
              <Text className="text-xs font-semibold text-text">{ev.eventType}</Text>
              <Text className="text-[10px] text-muted">{new Date(ev.createdAt).toLocaleString()}</Text>
              <Text className="text-xs text-muted mt-1">{learningLine(ev)}</Text>
            </Card>
          ))
        ) : (
          <EmptyState title="No learning events" />
        )
      ) : null}
    </ScrollView>
  );
}