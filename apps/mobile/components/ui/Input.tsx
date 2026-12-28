import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useViewport } from '@/hooks/useViewport';

interface InputProps {
  label?: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  error?: string;
  helper?: string;
  secureTextEntry?: boolean;
  /** Eye button to reveal a password / secret field. */
  passwordToggle?: boolean;
  keyboardType?: 'default' | 'email-address' | 'numeric' | 'phone-pad' | 'decimal-pad' | 'number-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  multiline?: boolean;
  /** Stretch to container width on desktop (default: compact max-width). */
  fullWidth?: boolean;
  /** Accessible name for screen readers when `label` is blank. */
  accessibilityLabel?: string;
  /** Drop bottom margin (inline toolbars / sticky search rows). */
  compact?: boolean;
  editable?: boolean;
  /** Attach to the underlying TextInput (focus management in line editors). */
  inputRef?: React.Ref<TextInput>;
  maxLength?: number;
  onFocus?: () => void;
  onBlur?: () => void;
  onSubmitEditing?: () => void;
  /** Browser autofill hint. Use `off` when the field accepts a mobile or an email. */
  autoComplete?: 'off' | 'tel' | 'email' | 'username';
}

export function Input({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  helper,
  secureTextEntry,
  passwordToggle = false,
  keyboardType = 'default',
  autoCapitalize = 'none',
  leftIcon,
  rightIcon,
  multiline = false,
  fullWidth = false,
  accessibilityLabel,
  compact = false,
  editable = true,
  inputRef,
  maxLength,
  onFocus,
  onBlur,
  onSubmitEditing,
  autoComplete,
}: InputProps) {
  const { isDesktop } = useViewport();
  const [revealed, setRevealed] = useState(false);
  const [focused, setFocused] = useState(false);
  const hideSecret = Boolean(secureTextEntry) && !(passwordToggle && revealed);
  const widthClass =
    fullWidth || !isDesktop
      ? 'w-full'
      : multiline
        ? 'w-full max-w-xl self-start'
        : 'w-full max-w-md self-start';

  return (
    <View className={`${compact ? 'mb-0' : 'mb-4'} ${widthClass}`}>
      {label ? <Text className="text-sm font-semibold text-text mb-1.5">{label}</Text> : null}
      <View
        className={`flex-row items-center rounded-lg border bg-card ${
          error ? 'border-danger' : focused ? 'border-accent' : 'border-border'
        } px-3 ${multiline ? 'items-start py-2' : ''} ${editable ? '' : 'opacity-70'}`}
      >
        {leftIcon}
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.();
          }}
          onSubmitEditing={onSubmitEditing}
          placeholder={placeholder}
          secureTextEntry={hideSecret}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoComplete={autoComplete}
          autoCorrect={false}
          multiline={multiline}
          editable={editable}
          maxLength={maxLength}
          accessibilityLabel={accessibilityLabel ?? label}
          // LTR so RN-web does not reverse typed characters in RTL locales / autofill quirks.
          style={
            {
              direction: 'ltr',
              writingDirection: 'ltr',
              textAlign: 'left',
              ...(Platform.OS === 'web' ? { outlineStyle: 'none' as const } : null),
            } as object
          }
          className={`flex-1 text-text ${multiline ? 'min-h-[88px] py-2 text-top' : 'py-3'} ${
            leftIcon ? 'ml-2' : ''
          }`}
          placeholderTextColor="#94A3B8"
        />
        {passwordToggle ? (
          <Pressable
            onPress={() => setRevealed((v) => !v)}
            accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
            hitSlop={8}
            className="pl-2 py-2"
          >
            <Ionicons
              name={revealed ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color="#64748B"
            />
          </Pressable>
        ) : (
          rightIcon
        )}
      </View>
      {error ? <Text className="text-xs text-danger mt-1">{error}</Text> : null}
      {helper && !error ? <Text className="text-xs text-muted mt-1">{helper}</Text> : null}
    </View>
  );
}
