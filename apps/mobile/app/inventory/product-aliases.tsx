/**
 * Product Alias Intelligence — enterprise IM administration.
 */
import React, { useState } from 'react';
import { View, Text, ScrollView, TextInput, Pressable } from 'react-native';
import { Stack } from 'expo-router';
import { Card, LoadingSkeleton, EmptyState } from '@/components/ui';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';
import {
  useProductAliasDashboard,
  useProductAliasLearning,
  useProductAliasList,
  type ProductAliasRow,
} from '@/services/product-aliases.queries';

type Tab = 'overview' | 'aliases' | 'learning';

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <View className="flex-1 min-w-[140px] p-3 rounded-xl border border-border bg-card">
      <Text className="text-[10px] uppercase text-muted">{label}</Text>
      <Text className="text-xl font-bold text-text mt-1">{value}</Text>
    </View>
  );
}

export default function ProductAliasesScreen() {
  const enterpriseIm = isEnterpriseImSurface();
  const [tab, setTab] = useState<Tab>('overview');
  const [q, setQ] = useState('');
  const [aliasPage, setAliasPage] = useState(1);
  const dashboard = useProductAliasDashboard(30);
  const list = useProductAliasList({ q: q.trim() || undefined, page: aliasPage, pageSize: 40 });
  const learning = useProductAliasLearning(1);

  if (!enterpriseIm) {
    return (
      <View className="p-4">
        <Text className="text-sm text-muted">Product Alias Intelligence is available on Enterprise IM.</Text>
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-surface" contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Stack.Screen options={{ title: 'Product aliases' }} />
      <Text className="text-lg font-bold text-text mb-1">Product Alias Intelligence</Text>
      <Text className="text-xs text-muted mb-4">
        Verified customer descriptions mapped to master SKUs. Learned from PO corrections — shared with inbound
        matching and the assistant.
      </Text>

      <View className="flex-row flex-wrap gap-2 mb-4">
        {(['overview', 'aliases', 'learning'] as Tab[]).map((t) => (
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
            onChangeText={(value) => { setQ(value); setAliasPage(1); }}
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
              </Card>
            ))
          ) : (
            <EmptyState title="No aliases yet — mappings appear after PO review" />
          )}
          {list.data ? (
            <View className="flex-row items-center justify-between mt-3">
              <Text className="text-xs text-muted">
                {list.data.total === 0 ? '0 aliases' : `Showing ${(aliasPage - 1) * 40 + 1}–${Math.min(aliasPage * 40, list.data.total)} of ${list.data.total}`}
              </Text>
              <View className="flex-row gap-2">
                <Pressable disabled={aliasPage <= 1} onPress={() => setAliasPage((page) => Math.max(1, page - 1))} className={`px-3 py-2 rounded-lg border border-border ${aliasPage <= 1 ? 'opacity-40' : ''}`}>
                  <Text className="text-xs text-text">Previous</Text>
                </Pressable>
                <Pressable disabled={aliasPage * 40 >= list.data.total} onPress={() => setAliasPage((page) => page + 1)} className={`px-3 py-2 rounded-lg border border-border ${aliasPage * 40 >= list.data.total ? 'opacity-40' : ''}`}>
                  <Text className="text-xs text-text">Next</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </>
      ) : null}

      {tab === 'learning' ? (
        learning.isLoading ? (
          <LoadingSkeleton className="h-48 rounded-2xl" />
        ) : learning.data?.items?.length ? (
          learning.data.items.map((ev: { id: string; eventType: string; createdAt: string }) => (
            <Card key={ev.id} className="p-3 mb-2">
              <Text className="text-xs font-semibold text-text">{ev.eventType}</Text>
              <Text className="text-[10px] text-muted">{new Date(ev.createdAt).toLocaleString()}</Text>
            </Card>
          ))
        ) : (
          <EmptyState title="No learning events" />
        )
      ) : null}
    </ScrollView>
  );
}