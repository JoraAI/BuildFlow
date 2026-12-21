/**
 * Searchable multi-select dropdown (bottom sheet on phone, dialog on tablet/web).
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SearchBar } from './SearchBar';
import { Button } from './Button';
import { useViewport } from '@/hooks/useViewport';
import type { SelectOption } from './Select';

interface MultiSelectProps {
  label?: string;
  values: string[];
  options: SelectOption[];
  placeholder?: string;
  onChange: (values: string[]) => void;
  title?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  compact?: boolean;
  helper?: string;
}

export function MultiSelect({
  label,
  values,
  options,
  placeholder = 'Select…',
  onChange,
  title = 'Select',
  searchPlaceholder = 'Search…',
  disabled = false,
  compact = false,
  helper,
}: MultiSelectProps) {
  const { isTablet } = useViewport();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<string[]>(values);

  useEffect(() => {
    if (open) {
      setSearch('');
      setDraft(values);
    }
  }, [open, values]);

  const triggerLabel = useMemo(() => {
    if (values.length === 0) return null;
    if (values.length === 1) {
      return options.find((o) => o.value === values[0])?.title ?? values[0];
    }
    return `${values.length} selected`;
  }, [values, options]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.title.toLowerCase().includes(q) ||
        (o.subtitle?.toLowerCase().includes(q) ?? false),
    );
  }, [options, search]);

  const toggle = (value: string) => {
    setDraft((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value],
    );
  };

  const apply = () => {
    onChange(draft);
    setOpen(false);
  };

  const clearAll = () => setDraft([]);

  return (
    <View className={compact ? 'flex-1 min-w-[140px]' : 'mb-3'}>
      {label ? (
        <Text className="text-sm font-semibold text-text mb-1.5">{label}</Text>
      ) : null}

      <Pressable
        onPress={() => !disabled && setOpen(true)}
        disabled={disabled}
        className={`flex-row items-center justify-between rounded-lg border bg-card ${
          disabled ? 'opacity-50 border-border' : 'border-border active:opacity-90'
        } ${compact ? 'px-2.5 py-2 min-h-[40px]' : 'px-3 py-3'}`}
      >
        <Text className={`flex-1 text-sm ${triggerLabel ? 'text-text' : 'text-muted'}`} numberOfLines={1}>
          {triggerLabel ?? placeholder}
        </Text>
        <Text className="text-muted ml-2">▾</Text>
      </Pressable>

      {helper ? <Text className="text-xs text-muted mt-1">{helper}</Text> : null}

      <Modal
        visible={open}
        transparent
        animationType={isTablet ? 'fade' : 'slide'}
        onRequestClose={() => setOpen(false)}
      >
        <Pressable className="flex-1 bg-black/40" onPress={() => setOpen(false)}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            className="flex-1 justify-end md:justify-center"
          >
            <Pressable
              onPress={(e) => e.stopPropagation()}
              className={`bg-card rounded-t-2xl md:rounded-2xl ${
                isTablet ? 'mx-auto w-full max-w-lg my-auto' : ''
              }`}
              style={isTablet ? { maxHeight: '80%' } : { maxHeight: '85%' }}
            >
              <View className="px-4 pt-4 pb-2 border-b border-border">
                <View className="flex-row items-center justify-between mb-2">
                  <Text className="text-base font-semibold text-text">{title}</Text>
                  <Pressable onPress={() => setOpen(false)} hitSlop={8}>
                    <Text className="text-muted text-base">✕</Text>
                  </Pressable>
                </View>
                <SearchBar value={search} onChangeText={setSearch} placeholder={searchPlaceholder} />
                <View className="flex-row items-center justify-between mt-2">
                  <Text className="text-xs text-muted">{draft.length} selected</Text>
                  <Pressable onPress={clearAll}>
                    <Text className="text-xs font-semibold text-primary">Clear all</Text>
                  </Pressable>
                </View>
              </View>

              <ScrollView
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                contentContainerClassName="p-2"
              >
                {filtered.length === 0 ? (
                  <Text className="text-sm text-muted text-center py-6">No matches.</Text>
                ) : (
                  filtered.map((o) => {
                    const on = draft.includes(o.value);
                    return (
                      <Pressable
                        key={o.value}
                        onPress={() => toggle(o.value)}
                        className={`flex-row items-center gap-2 px-2.5 py-2.5 rounded-lg mb-0.5 border ${
                          on ? 'bg-primary/5 border-primary/30' : 'border-transparent'
                        }`}
                      >
                        <View
                          className={`w-5 h-5 rounded border items-center justify-center ${
                            on ? 'bg-primary border-primary' : 'border-border bg-card'
                          }`}
                        >
                          {on ? <Text className="text-white text-xs font-bold">✓</Text> : null}
                        </View>
                        <View className="flex-1 min-w-0">
                          <Text className="text-sm text-text" numberOfLines={2}>
                            {o.title}
                          </Text>
                          {o.subtitle ? (
                            <Text className="text-xs text-muted" numberOfLines={1}>
                              {o.subtitle}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>

              <View className="p-4 border-t border-border">
                <Button label="Apply" onPress={apply} />
              </View>
            </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </View>
  );
}