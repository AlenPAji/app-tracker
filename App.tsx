import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import {
  AppState,
  Alert,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { getAccountRepository, getBudgetRepository, getCategoryRepository, getEmiRepository, getIncomeRepository, getNotificationRepository, getPromptRepository, getRawSmsRepository, getTransactionRepository } from './src/db';
import { getExpenseDataSource } from './src/db/ExpenseDataSource';
import {
  drainNativeSmsQueue,
  markTransactionAlreadyAdded,
  scanAndIngestSmsInbox,
  subscribeToNewTransactions,
  getSmsTrackingStartEpoch,
  type SmsTrackingStart,
} from './src/features/ingestion';
import { setSmsInboxScanSince, startSmsBackgroundSync, subscribeToSmsInbox } from './src/native/smsInbox';
import { notifyCrossedBudgetThresholds } from './src/features/budgets/budgetAlerts';
import notifee from '@notifee/react-native';
import type { Category, Transaction as StoredTransaction } from './src/types';

type Tab = 'Home' | 'Activity' | 'Plan' | 'Insights' | 'More';
type MoreRoute = 'menu' | 'Setup' | 'Alerts' | 'Categories' | 'Settings' | 'Messages';
type PlanSection = 'Budgets' | 'EMIs' | 'Income';
type Tone = 'mint' | 'coral' | 'violet' | 'amber' | 'blue';

type Transaction = {
  id: string;
  merchant: string;
  category: string;
  bank: string;
  amount: number;
  type: 'debit' | 'credit';
  time: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
  record: StoredTransaction;
};

const colors = {
  light: {
    canvas: '#F6F7F9',
    elevated: '#FFFFFF',
    ink: '#15202B',
    secondary: '#64717D',
    tertiary: '#8D98A3',
    line: '#E4E8EC',
    accent: '#168A72',
    accentSoft: '#DDF5EE',
    mint: '#168A72',
    mintSoft: '#DDF5EE',
    coral: '#D65D55',
    coralSoft: '#FBE6E3',
    violet: '#715AC7',
    violetSoft: '#ECE8FC',
    amber: '#A56B08',
    amberSoft: '#FFF0CC',
    blue: '#3779B8',
    blueSoft: '#E2EFFA',
    overlay: 'rgba(21,32,43,0.42)',
  },
  dark: {
    canvas: '#101416',
    elevated: '#1A2023',
    ink: '#F2F5F6',
    secondary: '#AAB5BA',
    tertiary: '#7E8A90',
    line: '#2A3338',
    accent: '#57C9A9',
    accentSoft: '#173A32',
    mint: '#57C9A9',
    mintSoft: '#173A32',
    coral: '#F08379',
    coralSoft: '#452522',
    violet: '#B1A1F0',
    violetSoft: '#302A4A',
    amber: '#F5C45A',
    amberSoft: '#41351D',
    blue: '#8BC1F0',
    blueSoft: '#1D3445',
    overlay: 'rgba(0,0,0,0.62)',
  },
};

const formatCurrency = (value: number) => `₹${value.toLocaleString('en-IN')}`;

const toUiTransaction = (record: StoredTransaction): Transaction => {
  const toneByCategory: Record<string, Tone> = {
    Food: 'coral', Travel: 'blue', Shopping: 'violet', Bills: 'amber', Groceries: 'mint',
    Entertainment: 'violet', Health: 'coral', Salary: 'mint', Freelance: 'mint',
  };
  const iconByCategory: Record<string, keyof typeof Ionicons.glyphMap> = {
    Food: 'restaurant-outline', Travel: 'train-outline', Shopping: 'bag-handle-outline',
    Bills: 'receipt-outline', Groceries: 'basket-outline', Salary: 'arrow-down-outline',
    Freelance: 'laptop-outline', Other: 'help-circle-outline',
  };
  const date = new Date(record.timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const dateLabel = date.toDateString() === today.toDateString()
    ? 'Today'
    : date.toDateString() === yesterday.toDateString()
      ? 'Yesterday'
      : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return {
    id: record.id,
    merchant: record.merchant || record.payee || 'Unknown merchant',
    category: record.promptState === 'answered' || record.categorySource === 'user'
      ? record.category
      : 'Needs category',
    bank: record.matchedSender || (record.accountLast4 ? `Account · ${record.accountLast4}` : (record.source === 'manual' ? 'Manual entry' : 'Bank SMS')),
    amount: record.amount,
    type: record.type,
    time: `${dateLabel} · ${date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`,
    icon: iconByCategory[record.category] ?? (record.type === 'credit' ? 'arrow-down-outline' : 'card-outline'),
    tone: toneByCategory[record.category] ?? (record.type === 'credit' ? 'mint' : 'amber'),
    record,
  };
};

function Icon({
  name,
  color,
  size = 22,
}: {
  name: keyof typeof Ionicons.glyphMap;
  color: string;
  size?: number;
}) {
  return <Ionicons name={name} color={color} size={size} />;
}

function Messages({ c, onBack }: { c: typeof colors.light; onBack: () => void }) {
  const [status, setStatus] = useState<'parsed' | 'unparsed' | 'ignored'>('parsed');
  const [search, setSearch] = useState('');
  const [messages, setMessages] = useState(() => getRawSmsRepository().getAll({ status: 'parsed' }));
  useEffect(() => {
    setMessages(getRawSmsRepository().getAll({ status }));
  }, [status]);
  const visible = messages.filter((message) => `${message.sender} ${message.body}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <PageHeader title="Bank messages" eyebrow="YOUR INBOX, EXPLAINED" c={c} onBack={onBack} />
      <View style={[styles.searchBox, { backgroundColor: c.elevated, borderColor: c.line }]}>
        <Icon name="search-outline" color={c.secondary} size={19} />
        <TextInput value={search} onChangeText={setSearch} placeholder="Search sender or message" placeholderTextColor={c.tertiary} style={[styles.searchInput, { color: c.ink }]} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {(['parsed', 'unparsed', 'ignored'] as const).map((item) => <FilterChip key={item} label={item[0].toUpperCase() + item.slice(1)} active={status === item} onPress={() => setStatus(item)} c={c} />)}
      </ScrollView>
      {visible.length === 0 ? <Surface c={c}><EmptyState c={c} /></Surface> : visible.map((message) => (
        <Surface key={message.id} c={c} style={styles.messageCard}>
          <View style={styles.messageMeta}><Text style={[styles.messageSender, { color: c.ink }]}>{message.sender}</Text><Text style={[styles.caption, { color: c.tertiary }]}>{new Date(message.epoch).toLocaleString('en-IN')}</Text></View>
          <View style={[styles.messageBubble, { backgroundColor: c.canvas }]}><Text style={[styles.messageBody, { color: c.secondary }]}>{message.body}</Text></View>
          <View style={styles.messageActions}><Text style={[styles.chipText, { color: message.status === 'parsed' ? c.accent : c.amber }]}>{message.status}</Text><Pressable onPress={() => Alert.alert('Message actions', 'Re-parse, edit fields, or ignore this sender from here.')}><Text style={[styles.link, { color: c.accent }]}>Review</Text></Pressable></View>
        </Surface>
      ))}
    </ScrollView>
  );
}

function Surface({ children, style, c }: { children: React.ReactNode; style?: object; c: typeof colors.light }) {
  return <View style={[styles.surface, { backgroundColor: c.elevated, borderColor: c.line }, style]}>{children}</View>;
}

function SectionTitle({ title, action, onPress, c }: { title: string; action?: string; onPress?: () => void; c: typeof colors.light }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={[styles.sectionHeading, { color: c.ink }]}>{title}</Text>
      {action ? <Pressable onPress={onPress} accessibilityRole="button" hitSlop={8}><Text style={[styles.link, { color: c.accent }]}>{action}</Text></Pressable> : null}
    </View>
  );
}

function Amount({ value, type, c, size = 17 }: { value: number; type: 'debit' | 'credit'; c: typeof colors.light; size?: number }) {
  return <Text style={{ color: type === 'credit' ? c.accent : c.ink, fontSize: size, fontWeight: '700' }}>{type === 'credit' ? '+' : '-'}{formatCurrency(value)}</Text>;
}

function TransactionRow({ item, c, onPress }: { item: Transaction; c: typeof colors.light; onPress: () => void }) {
  const tone = c[item.tone];
  const soft = c[`${item.tone}Soft` as keyof typeof c] as string;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.transactionRow, { opacity: pressed ? 0.72 : 1 }]} accessibilityRole="button" accessibilityLabel={`${item.merchant}, ${item.type === 'debit' ? 'spent' : 'received'} ${formatCurrency(item.amount)}`}>
      <View style={[styles.transactionIcon, { backgroundColor: soft }]}><Icon name={item.icon} color={tone as string} size={21} /></View>
      <View style={styles.transactionCopy}>
        <Text style={[styles.transactionMerchant, { color: c.ink }]} numberOfLines={1}>{item.merchant}</Text>
        <Text style={[styles.caption, { color: c.secondary }]}>{item.category} · {item.bank}</Text>
      </View>
      <View style={styles.amountCopy}><Amount value={item.amount} type={item.type} c={c} /><Text style={[styles.caption, { color: c.tertiary }]}>{item.time.split(' · ')[1]}</Text></View>
    </Pressable>
  );
}

function Dashboard({ c, onNavigate, onConnect, onQuickAdd, refreshKey }: { c: typeof colors.light; onNavigate: (tab: Tab) => void; onConnect: () => void; onQuickAdd: () => void; refreshKey: number }) {
  const [records, setRecords] = useState<Transaction[]>([]);
  const [summary, setSummary] = useState({
    todaySpent: 0,
    monthIncome: 0,
    pending: 0,
    bars: [0, 0, 0, 0, 0, 0, 0],
    commitments: [] as Array<{ icon: keyof typeof Ionicons.glyphMap; title: string; detail: string; amount: string }>,
  });
  const [budgetCards, setBudgetCards] = useState<Array<{ label: string; used: number; limit: number; period: string }>>([]);
  useEffect(() => {
    const transactionsRepository = getTransactionRepository();
    const budgetRepository = getBudgetRepository();
    const now = new Date();
    const dateString = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const today = dateString(now);
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const allBudgets = budgetRepository.getAll();
    const budgetFor = (period: 'daily' | 'weekly' | 'monthly') => allBudgets.find((budget) => budget.period === period && !budget.category);
    const budgetPeriods = [
      { label: 'Today', period: 'daily' as const, start: today },
      { label: 'This week', period: 'weekly' as const, start: dateString(weekStart) },
      { label: 'This month', period: 'monthly' as const, start: monthStart },
    ];
    setBudgetCards(budgetPeriods.map(({ label, period, start }) => {
      const budget = budgetFor(period);
      const used = transactionsRepository.getTotalByPeriod(start, today, 'debit');
      const limit = budget?.amount ?? 0;
      return { label, used, limit, period: limit ? `${formatCurrency(Math.max(0, limit - used))} left` : 'Set a limit' };
    }));
    const barsStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const dailyTotals = transactionsRepository.getTotalsByDay(dateString(barsStart), today);
    const dayValues = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(barsStart);
      date.setDate(barsStart.getDate() + index);
      return dailyTotals.find((item) => item.date === dateString(date))?.spent ?? 0;
    });
    const maxBar = Math.max(...dayValues, 1);
    const nextDateForDay = (day: number) => {
      const currentDay = new Date(now.getFullYear(), now.getMonth(), Math.min(day, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()));
      return currentDay >= new Date(now.getFullYear(), now.getMonth(), now.getDate())
        ? currentDay
        : new Date(now.getFullYear(), now.getMonth() + 1, Math.min(day, new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate()));
    };
    const nextEmi = getEmiRepository().getAll().sort((left, right) => nextDateForDay(left.dueDay).getTime() - nextDateForDay(right.dueDay).getTime())[0];
    const nextIncome = getIncomeRepository().getAll().filter((source) => source.recurring && source.creditDay)
      .sort((left, right) => nextDateForDay(left.creditDay ?? 1).getTime() - nextDateForDay(right.creditDay ?? 1).getTime())[0];
    setSummary({
      todaySpent: transactionsRepository.getTotalByPeriod(today, today, 'debit'),
      monthIncome: transactionsRepository.getTotalByPeriod(monthStart, today, 'credit'),
      pending: transactionsRepository.getNeedsCategorization().length,
      bars: dayValues.map((value) => Math.max(8, Math.round((value / maxBar) * 100))),
      commitments: [
        ...(nextEmi ? [{ icon: 'calendar-outline' as const, title: nextEmi.name, detail: `Due ${nextDateForDay(nextEmi.dueDay).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`, amount: formatCurrency(nextEmi.monthlyAmount) }] : []),
        ...(nextIncome ? [{ icon: 'wallet-outline' as const, title: nextIncome.name, detail: `Expected ${nextDateForDay(nextIncome.creditDay ?? 1).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`, amount: formatCurrency(nextIncome.net) }] : []),
      ],
    });
    setRecords(transactionsRepository.getAll({ limit: 3 }).map(toUiTransaction));
  }, [refreshKey]);
  const bars = summary.bars;
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.topRow}>
        <View><Text style={[styles.eyebrow, { color: c.accent }]}>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()}</Text><Text style={[styles.title, { color: c.ink }]}>Your money, in view.</Text></View>
        <Pressable style={[styles.avatar, { backgroundColor: c.accentSoft }]} accessibilityRole="button" accessibilityLabel="Open more options" onPress={() => onNavigate('More')}><Text style={[styles.avatarText, { color: c.accent }]}>A</Text></Pressable>
      </View>

      <Surface c={c} style={styles.runwayCard}>
        <View style={styles.runwayHead}>
          <View><Text style={[styles.cardLabel, { color: c.secondary }]}>SAFE TO SPEND TODAY</Text><Text style={[styles.runwayAmount, { color: c.ink }]}>{formatCurrency(budgetCards[0]?.limit ? Math.max(0, budgetCards[0].limit - budgetCards[0].used) : 0)}</Text></View>
          <View style={[styles.runwayMark, { backgroundColor: c.accentSoft }]}><Icon name="leaf-outline" color={c.accent} size={23} /></View>
        </View>
        <Text style={[styles.caption, { color: c.secondary }]}>After bills and planned commitments</Text>
        <View style={[styles.progressTrack, { backgroundColor: c.line, marginTop: 16 }]}><View style={[styles.progressFill, { width: `${Math.min(100, budgetCards[0]?.limit ? budgetCards[0].used / budgetCards[0].limit * 100 : 0)}%`, backgroundColor: c.accent }]} /></View>
        <View style={styles.runwayMeta}><Text style={[styles.caption, { color: c.secondary }]}>{formatCurrency(summary.todaySpent)} spent</Text><Text style={[styles.caption, { color: c.secondary }]}>{budgetCards[0]?.limit ? `${formatCurrency(budgetCards[0].limit)} daily plan` : 'No daily limit yet'}</Text></View>
      </Surface>

      <View style={styles.dashboardSectionHead}><SectionTitle title="Budget rhythm" action="See plan" onPress={() => onNavigate('Plan')} c={c} /></View>
      <View style={styles.budgetRhythmRow}>
        {budgetCards.map((item, index) => {
          const ratio = item.limit > 0 ? item.used / item.limit : 0;
          const tone = ratio >= 0.8 ? c.amber : c.accent;
          return (
            <Pressable key={item.label} onPress={() => onNavigate('Plan')} style={[styles.rhythmCard, { backgroundColor: c.elevated, borderColor: c.line }]} accessibilityRole="button" accessibilityLabel={`${item.label} budget, ${Math.round(ratio * 100)} percent used`}>
              <View style={styles.rhythmTop}><Text style={[styles.rhythmLabel, { color: c.secondary }]}>{item.label}</Text><View style={[styles.rhythmDot, { backgroundColor: tone }]} /></View>
              <Text style={[styles.rhythmPercent, { color: c.ink }]}>{Math.round(ratio * 100)}%</Text>
              <View style={[styles.rhythmTrack, { backgroundColor: c.line }]}><View style={[styles.rhythmFill, { width: `${ratio * 100}%`, backgroundColor: tone }]} /></View>
              <Text style={[styles.rhythmFoot, { color: c.secondary }]}>{item.period}</Text>
              {index === 2 && item.limit > 0 ? <Text style={[styles.caption, { color: c.tertiary, marginTop: 3 }]}>{formatCurrency(item.used)} of {formatCurrency(item.limit)}</Text> : null}
            </Pressable>
          );
        })}
      </View>

      <View style={[styles.metricRow, { marginTop: 6 }]}>
        <Metric label="Spent today" value={formatCurrency(summary.todaySpent)} icon="arrow-up-outline" tone="coral" c={c} />
        <Metric label="Income this month" value={formatCurrency(summary.monthIncome)} icon="arrow-down-outline" tone="mint" c={c} />
      </View>

      <View style={[styles.commitmentCard, { backgroundColor: c.ink }]}>
        <View style={styles.commitmentHeading}><Text style={styles.darkLabel}>UP NEXT</Text><Pressable onPress={() => onNavigate('Plan')} accessibilityRole="button"><Text style={[styles.link, { color: c.accent }]}>View plan</Text></Pressable></View>
        {summary.commitments.length ? summary.commitments.map((item) => <View key={item.title} style={styles.commitmentRow}><View style={[styles.commitmentIcon, { backgroundColor: 'rgba(255,255,255,0.12)' }]}><Icon name={item.icon} color={item.icon === 'wallet-outline' ? c.accent : c.amber} size={20} /></View><View style={styles.commitmentCopy}><Text style={styles.commitmentName}>{item.title}</Text><Text style={styles.commitmentDetail}>{item.detail}</Text></View><Text style={styles.commitmentAmount}>{item.amount}</Text></View>) : <><Text style={styles.commitmentName}>No upcoming commitments yet</Text><Text style={styles.commitmentDetail}>Add salary and EMI details under Plan to see upcoming dates.</Text></>}
      </View>

      <View style={styles.quickActionsRow}>
        <Pressable style={[styles.quickAction, { backgroundColor: c.accent }]} onPress={onQuickAdd} accessibilityRole="button"><Icon name="add" color="#FFFFFF" size={20} /><Text style={styles.quickActionPrimary}>Add expense</Text></Pressable>
        <Pressable style={[styles.quickAction, { backgroundColor: c.elevated, borderColor: c.line }]} onPress={() => onNavigate('Activity')} accessibilityRole="button"><Icon name="list-outline" color={c.ink} size={19} /><Text style={[styles.quickActionSecondary, { color: c.ink }]}>All activity</Text></Pressable>
      </View>

      <View style={styles.uncategorizedBanner}>
        <View style={[styles.uncategorizedIcon, { backgroundColor: c.amberSoft }]}><Icon name="help-circle-outline" color={c.amber} size={19} /></View>
        <View style={styles.connectCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{summary.pending} {summary.pending === 1 ? 'transaction needs' : 'transactions need'} a category</Text><Text style={[styles.caption, { color: c.secondary }]}>A quick answer helps your budget stay accurate.</Text></View>
        <Pressable onPress={() => onNavigate('Activity')} accessibilityRole="button" accessibilityLabel="Review uncategorized transactions"><Icon name="chevron-forward" color={c.secondary} size={20} /></Pressable>
      </View>

      <SectionTitle title="Recent activity" action="See all" onPress={() => onNavigate('Activity')} c={c} />
      <Surface c={c} style={styles.listCard}>
        {records.map((item) => <TransactionRow key={item.id} item={item} c={c} onPress={() => onNavigate('Activity')} />)}
        {!records.length ? <Text style={[styles.caption, { color: c.secondary, padding: 16 }]}>Your saved transactions will show here.</Text> : null}
      </Surface>
      <Pressable onPress={onConnect} style={[styles.connectBanner, { backgroundColor: c.canvas, borderColor: c.line, borderWidth: 1 }]} accessibilityRole="button" accessibilityLabel="Connect bank SMS">
        <View style={[styles.connectIcon, { backgroundColor: c.accentSoft }]}><Icon name="chatbubble-ellipses-outline" color={c.accent} size={20} /></View>
        <View style={styles.connectCopy}><Text style={[styles.connectTitle, { color: c.ink }]}>Automatic transaction capture</Text><Text style={[styles.caption, { color: c.secondary }]}>Connect bank SMS on this device.</Text></View>
        <Icon name="arrow-forward" color={c.accent} size={19} />
      </Pressable>
      <View style={styles.bottomSpace} />
    </ScrollView>
  );
}

function Metric({ label, value, icon, tone, c }: { label: string; value: string; icon: keyof typeof Ionicons.glyphMap; tone: Tone; c: typeof colors.light }) {
  return <Surface c={c} style={styles.metric}><View style={[styles.metricIcon, { backgroundColor: c[`${tone}Soft` as keyof typeof c] as string }]}><Icon name={icon} color={c[tone] as string} size={17} /></View><Text style={[styles.metricLabel, { color: c.secondary }]}>{label}</Text><Text style={[styles.metricValue, { color: c.ink }]}>{value}</Text></Surface>;
}

function Activity({ c, onQuickAdd, refreshKey, onChanged }: { c: typeof colors.light; onQuickAdd: () => void; refreshKey: number; onChanged: () => void }) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'All' | 'Needs category' | 'Spent' | 'Received'>('All');
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [filtered, setFiltered] = useState<Transaction[]>([]);
  const [spentThisMonth, setSpentThisMonth] = useState(0);
  useEffect(() => {
    const repository = getTransactionRepository();
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    let active = true;
    void getExpenseDataSource().listTransactions({
      type: scope === 'Spent' ? 'debit' : scope === 'Received' ? 'credit' : undefined,
      needsCategory: scope === 'Needs category' || undefined,
      search: query.trim() || undefined,
    }).then((matches) => {
      if (active) setFiltered(matches.map(toUiTransaction));
    }).catch((error: unknown) => {
      console.error('[Ledger] Could not load transactions', error);
    });
    setSpentThisMonth(repository.getTotalByPeriod(monthStart, today, 'debit'));
    return () => { active = false; };
  }, [query, refreshKey, scope]);
  const grouped = filtered.reduce<Array<{ title: string; data: Transaction[] }>>((sections, item) => {
    const date = new Date(item.record.timestamp);
    const title = date.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
    const existing = sections[sections.length - 1];
    if (existing?.title === title) existing.data.push(item);
    else sections.push({ title, data: [item] });
    return sections;
  }, []);
  return (
    <>
    <SectionList
      sections={grouped}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.content}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={<><View style={styles.topRow}><View><Text style={[styles.eyebrow, { color: c.accent }]}>YOUR LEDGER</Text><Text style={[styles.title, { color: c.ink }]}>Transactions</Text></View><Pressable style={[styles.roundButton, { backgroundColor: c.accent, borderColor: c.accent }]} onPress={onQuickAdd} accessibilityRole="button" accessibilityLabel="Add transaction"><Icon name="add" color="#FFFFFF" size={23} /></Pressable></View><View style={[styles.activitySummary, { backgroundColor: c.elevated, borderColor: c.line }]}><View><Text style={[styles.cardLabel, { color: c.secondary }]}>SPENT THIS MONTH</Text><Text style={[styles.activityTotal, { color: c.ink }]}>{formatCurrency(spentThisMonth)}</Text></View><View style={[styles.activitySummaryDivider, { backgroundColor: c.line }]} /><View><Text style={[styles.cardLabel, { color: c.secondary }]}>TRANSACTIONS</Text><Text style={[styles.activityCount, { color: c.ink }]}>{filtered.length}</Text></View></View><View style={[styles.searchBox, { backgroundColor: c.elevated, borderColor: c.line }]}><Icon name="search-outline" color={c.tertiary} size={20} /><TextInput value={query} onChangeText={setQuery} placeholder="Search merchant or category" placeholderTextColor={c.tertiary} style={[styles.searchInput, { color: c.ink }]} accessibilityLabel="Search transactions" /></View><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}><FilterChip label="All" active={scope === 'All'} onPress={() => setScope('All')} c={c} /><FilterChip label="Needs category" active={scope === 'Needs category'} onPress={() => setScope('Needs category')} c={c} /><FilterChip label="Spent" active={scope === 'Spent'} onPress={() => setScope('Spent')} c={c} /><FilterChip label="Received" active={scope === 'Received'} onPress={() => setScope('Received')} c={c} /></ScrollView><View style={styles.filterMeta}><Text style={[styles.caption, { color: c.secondary }]}>{filtered.length} transactions</Text></View></>}
      renderSectionHeader={({ section }) => <Text style={[styles.sectionEyebrow, { color: c.tertiary }]}>{section.title}</Text>}
      renderItem={({ item }) => <Surface c={c} style={styles.listCard}><TransactionRow item={item} c={c} onPress={() => setSelectedTransaction(item)} /></Surface>}
      ListEmptyComponent={<EmptyState c={c} />}
      showsVerticalScrollIndicator={false}
    />
    <TransactionDetailSheet transaction={selectedTransaction} onClose={() => setSelectedTransaction(null)} onSaved={() => { setSelectedTransaction(null); onChanged(); }} c={c} />
    </>
  );
}

function FilterChip({ label, active, onPress, c }: { label: string; active: boolean; onPress: () => void; c: typeof colors.light }) {
  return <Pressable onPress={onPress} style={[styles.chip, { backgroundColor: active ? c.ink : c.elevated, borderColor: active ? c.ink : c.line }]} accessibilityRole="button" accessibilityState={{ selected: active }}><Text style={[styles.chipText, { color: active ? c.canvas : c.secondary }]}>{label}</Text></Pressable>;
}

function EmptyState({ c }: { c: typeof colors.light }) {
  return <View style={styles.empty}><View style={[styles.emptyIcon, { backgroundColor: c.accentSoft }]}><Icon name="sparkles-outline" color={c.accent} size={26} /></View><Text style={[styles.emptyTitle, { color: c.ink }]}>Nothing matches</Text><Text style={[styles.emptyBody, { color: c.secondary }]}>Try a different merchant, category, or time range.</Text></View>;
}

function Insights({ c }: { c: typeof colors.light }) {
  const repository = getTransactionRepository();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const previousMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const previousMonthStart = `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, '0')}-01`;
  const previousMonthEnd = `${now.getFullYear()}-${String(now.getMonth()).padStart(2, '0')}-${String(new Date(now.getFullYear(), now.getMonth(), 0).getDate()).padStart(2, '0')}`;
  const spending = repository.getTotalByPeriod(monthStart, today, 'debit');
  const previousSpending = repository.getTotalByPeriod(previousMonthStart, previousMonthEnd, 'debit');
  const categories = repository.getTotalsByCategory(monthStart, today);
  const categoryColors: Record<string, string> = { Food: c.coral, Shopping: c.violet, Travel: c.blue, Bills: c.amber, Groceries: c.mint };
  const maxCategory = Math.max(...categories.map((category) => category.total), 1);
  const dailyStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const dailyStart = `${dailyStartDate.getFullYear()}-${String(dailyStartDate.getMonth() + 1).padStart(2, '0')}-${String(dailyStartDate.getDate()).padStart(2, '0')}`;
  const days = repository.getTotalsByDay(dailyStart, today);
  const maxDaily = Math.max(...days.map((day) => day.spent), 1);
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <View style={styles.topRow}><View><Text style={[styles.eyebrow, { color: c.accent }]}>A CLEARER VIEW</Text><Text style={[styles.title, { color: c.ink }]}>Insights</Text></View><View style={[styles.monthSelector, { backgroundColor: c.elevated, borderColor: c.line }]}><Text style={[styles.monthText, { color: c.ink }]}>{now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</Text></View></View>
    <Surface c={c} style={styles.insightHero}><Text style={[styles.cardLabel, { color: c.secondary }]}>SPENDING THIS MONTH</Text><Text style={[styles.insightTotal, { color: c.ink }]}>{formatCurrency(spending)}</Text><Text style={[styles.caption, { color: previousSpending ? c.accent : c.secondary }]}>{previousSpending ? `${formatCurrency(Math.abs(previousSpending - spending))} ${spending <= previousSpending ? 'less' : 'more'} than last month` : 'Previous month has no recorded spending yet'}</Text><View style={styles.pulseChart}>{Array.from({ length: 7 }, (_, index) => { const date = new Date(dailyStartDate); date.setDate(dailyStartDate.getDate() + index); const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; const amount = days.find((day) => day.date === key)?.spent ?? 0; return <View key={key} style={[styles.barWrap, { height: 92 }]}><View style={[styles.bar, { height: `${Math.max(7, amount / maxDaily * 100)}%`, backgroundColor: amount ? c.accent : c.line }]} /></View>; })}</View><View style={styles.chartLabels}>{Array.from({ length: 7 }, (_, index) => { const date = new Date(dailyStartDate); date.setDate(dailyStartDate.getDate() + index); return <Text key={index} style={[styles.caption, { color: c.tertiary }]}>{date.toLocaleDateString('en-IN', { weekday: 'short' })}</Text>; })}</View></Surface>
    <SectionTitle title="Where it goes" c={c} />
    <Surface c={c} style={styles.listCard}>{categories.map((category) => <View key={category.category} style={styles.categoryRow}><View style={[styles.categoryDot, { backgroundColor: categoryColors[category.category] ?? c.accent }]} /><Text style={[styles.categoryName, { color: c.ink }]}>{category.category}</Text><View style={styles.categoryTrack}><View style={[styles.categoryFill, { width: `${Math.min(100, category.total / maxCategory * 100)}%`, backgroundColor: categoryColors[category.category] ?? c.accent }]} /></View><Text style={[styles.categoryAmount, { color: c.secondary }]}>{formatCurrency(category.total)}</Text></View>)}{!categories.length ? <Text style={[styles.caption, { color: c.secondary, padding: 16 }]}>Category insights will appear after you record spending.</Text> : null}</Surface>
    <View style={[styles.insightNote, { backgroundColor: c.accentSoft }]}><Icon name="lock-closed-outline" color={c.accent} size={19} /><Text style={[styles.insightNoteText, { color: c.ink }]}>These insights are calculated from transactions stored on this device.</Text></View>
  </ScrollView>;
}

function Plan({ c, section, onSectionChange, onAlerts, onDataChanged }: { c: typeof colors.light; section: PlanSection; onSectionChange: (value: PlanSection) => void; onAlerts: () => void; onDataChanged: () => void }) {
  const [budgetFormVisible, setBudgetFormVisible] = useState(false);
  const [entryFormVisible, setEntryFormVisible] = useState(false);
  const addEntry = () => {
    if (section === 'Budgets') setBudgetFormVisible(true);
    else setEntryFormVisible(true);
  };
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.topRow}><View><Text style={[styles.eyebrow, { color: c.accent }]}>PLAN AHEAD</Text><Text style={[styles.title, { color: c.ink }]}>{section}</Text></View><Pressable style={[styles.roundButton, { backgroundColor: c.accent, borderColor: c.accent }]} onPress={addEntry} accessibilityRole="button" accessibilityLabel={`Add ${section.toLowerCase()}`}><Icon name="add" color="#FFFFFF" size={23} /></Pressable></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.planSegments}>
        {(['Budgets', 'EMIs', 'Income'] as const).map((item) => <FilterChip key={item} label={item} active={section === item} onPress={() => onSectionChange(item)} c={c} />)}
      </ScrollView>
      {section === 'Budgets' ? <BudgetOverview c={c} onAlerts={onAlerts} /> : null}
      {section === 'EMIs' ? <EmiOverview c={c} /> : null}
      {section === 'Income' ? <IncomeOverview c={c} /> : null}
      <BudgetEntrySheet visible={budgetFormVisible} onClose={() => setBudgetFormVisible(false)} onSaved={() => { setBudgetFormVisible(false); onDataChanged(); }} c={c} />
      {section !== 'Budgets' ? <PlanEntrySheet visible={entryFormVisible} section={section} onClose={() => setEntryFormVisible(false)} onSaved={() => { setEntryFormVisible(false); onDataChanged(); }} c={c} /> : null}
    </ScrollView>
  );
}

function BudgetOverview({ c, onAlerts }: { c: typeof colors.light; onAlerts: () => void }) {
  const [period, setPeriod] = useState<'Daily' | 'Weekly' | 'Monthly'>('Monthly');
  const periodKey = period.toLowerCase() as 'daily' | 'weekly' | 'monthly';
  const budgetRepository = getBudgetRepository();
  const budgets = budgetRepository.getAll().filter((budget) => budget.period === periodKey).map((budget) => ({
    name: budget.label || (budget.category ?? `Overall ${period.toLowerCase()}`),
    used: budgetRepository.getSpent({ period: periodKey, category: budget.category }),
    limit: budget.amount,
    icon: (budget.category === 'Food' ? 'restaurant-outline' : budget.category === 'Travel' ? 'train-outline' : 'wallet-outline') as keyof typeof Ionicons.glyphMap,
    tone: (budget.category === 'Food' ? 'coral' : budget.category === 'Travel' ? 'blue' : 'mint') as Tone,
  }));
  const overall = budgets.find((budget) => budget.name.toLowerCase().includes('overall')) ?? budgets[0];
  const overallRatio = overall && overall.limit > 0 ? Math.min(1, overall.used / overall.limit) : 0;
  const remaining = overall ? Math.max(0, overall.limit - overall.used) : 0;
  return <>
    <View style={[styles.planSummary, { backgroundColor: c.ink }]}><View><Text style={styles.darkLabel}>LEFT THIS {period.toUpperCase()}</Text><Text style={styles.darkTotal}>{formatCurrency(remaining)}</Text><Text style={styles.commitmentDetail}>{overall ? `${formatCurrency(overall.used)} spent` : 'Add a limit to start tracking'}</Text></View><View style={[styles.summaryRing, { borderColor: c.accent }]}><Text style={[styles.ringText, { color: c.accent }]}>{overall ? `${Math.round(overallRatio * 100)}%` : '—'}</Text><Text style={styles.ringLabel}>used</Text></View></View>
    <View style={styles.periodSelector}>{(['Daily', 'Weekly', 'Monthly'] as const).map((item) => <FilterChip key={item} label={item} active={period === item} onPress={() => setPeriod(item)} c={c} />)}</View>
    <View style={styles.planTitleRow}><SectionTitle title={`${period} limits`} c={c} /><Pressable onPress={onAlerts} accessibilityRole="button"><Text style={[styles.link, { color: c.accent }]}>Alert rules</Text></Pressable></View>
    {budgets.map((budget) => {
      const ratio = budget.limit > 0 ? budget.used / budget.limit : 0;
      const tone = ratio >= 1 ? 'coral' : ratio >= 0.7 ? 'amber' : 'mint';
      return <Surface c={c} key={budget.name} style={styles.budgetCard}><View style={styles.budgetTop}><View style={[styles.budgetIcon, { backgroundColor: c[`${budget.tone}Soft` as keyof typeof c] as string }]}><Icon name={budget.icon} color={c[budget.tone] as string} size={20} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{budget.name}</Text><Text style={[styles.caption, { color: c.secondary }]}>{formatCurrency(budget.used)} of {formatCurrency(budget.limit)}</Text></View><Text style={[styles.percent, { color: c[tone] as string }]}>{Math.round(ratio * 100)}%</Text></View><View style={[styles.progressTrack, { backgroundColor: c.line }]}><View style={[styles.progressFill, { width: `${Math.min(ratio, 1) * 100}%`, backgroundColor: c[tone] as string }]} /></View><Text style={[styles.budgetFoot, { color: c.secondary }]}>{ratio >= 1 ? 'Over limit' : `${formatCurrency(budget.limit - budget.used)} available · alert at 80%`}</Text></Surface>;
    })}
    {!budgets.length ? <EmptyState c={c} /> : null}
  </>;
}

function BudgetEntrySheet({ visible, onClose, onSaved, c }: { visible: boolean; onClose: () => void; onSaved: () => void; c: typeof colors.light }) {
  const [amount, setAmount] = useState('');
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [category, setCategory] = useState('');
  const save = () => {
    const value = Number(amount.replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0) {
      Alert.alert('Enter a valid budget', 'The limit must be greater than zero.');
      return;
    }
    try {
      getBudgetRepository().save({ amount: value, period, category: category ? category as Category : null });
      setAmount('');
      setCategory('');
      onSaved();
    } catch (error) {
      console.error('[Budget] Could not save budget', error);
      Alert.alert('Could not save budget', 'A budget for this period and category may already exist.');
    }
  };
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}><View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}><View style={[styles.sheet, { backgroundColor: c.elevated }]}><View style={[styles.grabber, { backgroundColor: c.line }]} /><Text style={[styles.sheetTitle, { color: c.ink }]}>Set a budget</Text><Text style={[styles.sheetBody, { color: c.secondary }]}>Your limit stays on this device.</Text><Text style={[styles.fieldLabel, { color: c.secondary }]}>LIMIT IN RUPEES</Text><TextInput value={amount} onChangeText={setAmount} placeholder="e.g. 25000" placeholderTextColor={c.tertiary} keyboardType="decimal-pad" style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} accessibilityLabel="Budget limit" /><Text style={[styles.fieldLabel, { color: c.secondary }]}>PERIOD</Text><View style={styles.periodSelector}>{(['daily', 'weekly', 'monthly'] as const).map((value) => <FilterChip key={value} label={value[0].toUpperCase() + value.slice(1)} active={period === value} onPress={() => setPeriod(value)} c={c} />)}</View><Text style={[styles.fieldLabel, { color: c.secondary }]}>SCOPE</Text><View style={styles.periodSelector}><FilterChip label="Overall" active={!category} onPress={() => setCategory('')} c={c} />{['Food', 'Travel', 'Shopping', 'Bills', 'Groceries'].map((value) => <FilterChip key={value} label={value} active={category === value} onPress={() => setCategory(value)} c={c} />)}</View><Pressable onPress={save} style={[styles.primaryButton, { backgroundColor: c.accent }]} accessibilityRole="button"><Text style={styles.primaryButtonText}>Save budget</Text></Pressable><Pressable onPress={onClose} style={styles.cancelButton}><Text style={[styles.cancelText, { color: c.secondary }]}>Cancel</Text></Pressable></View></View></Modal>;
}

function PlanEntrySheet({ visible, section, onClose, onSaved, c }: { visible: boolean; section: 'EMIs' | 'Income'; onClose: () => void; onSaved: () => void; c: typeof colors.light }) {
  const [name, setName] = useState('');
  const [lender, setLender] = useState('');
  const [amount, setAmount] = useState('');
  const [gross, setGross] = useState('');
  const [deductions, setDeductions] = useState('');
  const [interestRate, setInterestRate] = useState('');
  const [tenure, setTenure] = useState('');
  const [creditDay, setCreditDay] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const isIncome = section === 'Income';
  const save = () => {
    try {
      if (isIncome) {
        const netAmount = Number(amount);
        const deductionsAmount = Number(deductions || 0);
        const grossAmount = gross.trim() ? Number(gross) : netAmount + deductionsAmount;
        getIncomeRepository().save({
          name,
          type: 'salary',
          gross: grossAmount,
          deductions: deductionsAmount,
          net: netAmount,
          creditDay: Number(creditDay),
          recurring: true,
        });
      } else {
        const date = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? new Date(`${startDate}T00:00:00`) : null;
        if (!date || Number.isNaN(date.getTime())) throw new Error('Enter a start date as YYYY-MM-DD');
        getEmiRepository().save({
          name,
          lender: lender.trim() || null,
          principal: Number(amount),
          interestRateBps: Math.round(Number(interestRate || 0) * 100),
          tenureMonths: Number(tenure),
          monthlyAmount: Number(gross),
          startDate,
          dueDay: date.getDate(),
        });
      }
      setName('');
      setLender('');
      setAmount('');
      setGross('');
      setDeductions('');
      setInterestRate('');
      setTenure('');
      setCreditDay('');
      onSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Please review the details and try again.';
      Alert.alert(`Could not save ${isIncome ? 'income source' : 'EMI'}`, message);
    }
  };
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}><View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}><ScrollView style={[styles.detailSheet, { backgroundColor: c.elevated }]} contentContainerStyle={styles.detailSheetContent} keyboardShouldPersistTaps="handled"><View style={[styles.grabber, { backgroundColor: c.line }]} /><Text style={[styles.sheetTitle, { color: c.ink }]}>{isIncome ? 'Add salary profile' : 'Add an EMI'}</Text><Text style={[styles.sheetBody, { color: c.secondary }]}>Details are stored only on this device.</Text><Text style={[styles.fieldLabel, { color: c.secondary }]}>{isIncome ? 'SOURCE NAME' : 'LOAN NAME'}</Text><TextInput value={name} onChangeText={setName} placeholder={isIncome ? 'e.g. Monthly salary' : 'e.g. Home loan'} placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>{isIncome ? 'EXPECTED TAKE-HOME (₹)' : 'PRINCIPAL (₹)'}</Text><TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} />{isIncome ? <><Text style={[styles.fieldLabel, { color: c.secondary }]}>GROSS AMOUNT (₹)</Text><TextInput value={gross} onChangeText={setGross} keyboardType="decimal-pad" placeholder="Optional" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>DEDUCTIONS (₹)</Text><TextInput value={deductions} onChangeText={setDeductions} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>EXPECTED CREDIT DAY (1–31)</Text><TextInput value={creditDay} onChangeText={setCreditDay} keyboardType="number-pad" placeholder="5" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /></> : <><Text style={[styles.fieldLabel, { color: c.secondary }]}>LENDER</Text><TextInput value={lender} onChangeText={setLender} placeholder="Optional" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>MONTHLY PAYMENT (₹)</Text><TextInput value={gross} onChangeText={setGross} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>ANNUAL INTEREST (%)</Text><TextInput value={interestRate} onChangeText={setInterestRate} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>TENURE (MONTHS)</Text><TextInput value={tenure} onChangeText={setTenure} keyboardType="number-pad" placeholder="12" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>FIRST DUE DATE (YYYY-MM-DD)</Text><TextInput value={startDate} onChangeText={setStartDate} placeholder="2026-01-05" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /> </>}<Pressable onPress={save} style={[styles.primaryButton, { backgroundColor: c.accent }]} accessibilityRole="button"><Text style={styles.primaryButtonText}>Save {isIncome ? 'income source' : 'EMI'}</Text></Pressable><Pressable onPress={onClose} style={styles.cancelButton}><Text style={[styles.cancelText, { color: c.secondary }]}>Cancel</Text></Pressable></ScrollView></View></Modal>;
}

function AccountEntrySheet({ visible, onClose, onSaved, c }: { visible: boolean; onClose: () => void; onSaved: () => void; c: typeof colors.light }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<'bank' | 'credit_card' | 'wallet' | 'cash'>('bank');
  const [last4, setLast4] = useState('');
  const save = () => {
    try {
      if (!name.trim()) throw new Error('Enter an account name.');
      if (last4 && !/^\d{4}$/.test(last4)) throw new Error('Enter only the last four digits, or leave this blank.');
      getAccountRepository().save({ name, type, last4: last4 || null, openingBalance: 0, currency: 'INR' });
      setName('');
      setLast4('');
      onSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Please try again.';
      Alert.alert('Could not save account', message);
    }
  };
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}><View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}><View style={[styles.sheet, { backgroundColor: c.elevated }]}><View style={[styles.grabber, { backgroundColor: c.line }]} /><Text style={[styles.sheetTitle, { color: c.ink }]}>Add an account</Text><Text style={[styles.sheetBody, { color: c.secondary }]}>Only a name and optional last four digits are stored.</Text><Text style={[styles.fieldLabel, { color: c.secondary }]}>ACCOUNT NAME</Text><TextInput value={name} onChangeText={setName} placeholder="e.g. HDFC savings" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Text style={[styles.fieldLabel, { color: c.secondary }]}>ACCOUNT TYPE</Text><View style={styles.periodSelector}>{(['bank', 'credit_card', 'wallet', 'cash'] as const).map((value) => <FilterChip key={value} label={value.replace('_', ' ')} active={type === value} onPress={() => setType(value)} c={c} />)}</View><Text style={[styles.fieldLabel, { color: c.secondary }]}>LAST FOUR DIGITS (OPTIONAL)</Text><TextInput value={last4} onChangeText={(value) => setLast4(value.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" maxLength={4} placeholder="4821" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} /><Pressable onPress={save} style={[styles.primaryButton, { backgroundColor: c.accent }]} accessibilityRole="button"><Text style={styles.primaryButtonText}>Save account</Text></Pressable><Pressable onPress={onClose} style={styles.cancelButton}><Text style={[styles.cancelText, { color: c.secondary }]}>Cancel</Text></Pressable></View></View></Modal>;
}

function EmiOverview({ c }: { c: typeof colors.light }) {
  const emis = getEmiRepository().getAll();
  const monthlyCommitment = emis.reduce((sum, emi) => sum + emi.monthlyAmount, 0);
  const nextDue = (day: number) => {
    const now = new Date();
    const thisMonth = new Date(now.getFullYear(), now.getMonth(), Math.min(day, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()));
    if (thisMonth >= new Date(now.getFullYear(), now.getMonth(), now.getDate())) return thisMonth;
    return new Date(now.getFullYear(), now.getMonth() + 1, Math.min(day, new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate()));
  };
  return <>
    <View style={[styles.planSummary, { backgroundColor: c.ink }]}><View><Text style={styles.darkLabel}>MONTHLY EMI COMMITMENT</Text><Text style={styles.darkTotal}>{formatCurrency(monthlyCommitment)}</Text><Text style={styles.commitmentDetail}>{emis.length} active {emis.length === 1 ? 'loan' : 'loans'}</Text></View><View style={[styles.summaryIcon, { backgroundColor: 'rgba(255,255,255,0.12)' }]}><Icon name="calendar-outline" color={c.accent} size={25} /></View></View>
    <SectionTitle title="Upcoming payments" c={c} />
    {emis.map((emi) => <Surface key={emi.id} c={c} style={styles.loanCard}><View style={styles.loanTop}><View style={[styles.budgetIcon, { backgroundColor: c.blueSoft }]}><Icon name="calendar-outline" color={c.blue} size={20} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{emi.name}</Text><Text style={[styles.caption, { color: c.secondary }]}>{emi.lender || 'Lender not set'}</Text></View><Text style={[styles.loanDue, { color: c.amber }]}>Due {nextDue(emi.dueDay).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</Text></View><View style={[styles.loanDivider, { backgroundColor: c.line }]} /><View style={styles.loanStats}><View><Text style={[styles.cardLabel, { color: c.secondary }]}>MONTHLY PAYMENT</Text><Text style={[styles.loanValue, { color: c.ink }]}>{formatCurrency(emi.monthlyAmount)}</Text></View><View><Text style={[styles.cardLabel, { color: c.secondary }]}>OUTSTANDING</Text><Text style={[styles.loanValue, { color: c.ink }]}>{formatCurrency(emi.outstanding)}</Text></View></View><Text style={[styles.caption, { color: c.secondary, marginTop: 10 }]}>{emi.remainingInstallments} of {emi.tenureMonths} installments remaining</Text></Surface>)}
    {!emis.length ? <EmptyState c={c} /> : null}
    <View style={[styles.reminderNote, { backgroundColor: c.accentSoft }]}><Icon name="information-circle-outline" color={c.accent} size={19} /><Text style={[styles.insightNoteText, { color: c.ink }]}>The schedule is stored locally. Due-date notifications are not scheduled yet.</Text></View>
  </>;
}

function IncomeOverview({ c }: { c: typeof colors.light }) {
  const incomeTransactions = getTransactionRepository().getAll({ type: 'credit', limit: 5 }).map(toUiTransaction);
  const sources = getIncomeRepository().getAll();
  const expected = sources.filter((source) => source.recurring).reduce((sum, source) => sum + source.net, 0);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const received = getTransactionRepository().getTotalByPeriod(monthStart, today, 'credit');
  return <>
    <View style={[styles.incomeHero, { backgroundColor: c.ink }]}><View style={styles.commitmentHeading}><Text style={styles.darkLabel}>EXPECTED MONTHLY INCOME</Text><View style={[styles.incomeStatus, { backgroundColor: 'rgba(87,201,169,0.18)' }]}><Text style={[styles.caption, { color: c.accent, fontWeight: '700' }]}>{expected ? 'Recurring' : 'Not set'}</Text></View></View><Text style={styles.darkTotal}>{formatCurrency(expected)}</Text><View style={styles.incomeProgressTrack}><View style={[styles.incomeProgressFill, { backgroundColor: c.accent, width: `${expected ? Math.min(received / expected * 100, 100) : 0}%` }]} /></View><View style={styles.commitmentHeading}><Text style={styles.commitmentDetail}>Received {formatCurrency(received)}</Text><Text style={styles.commitmentDetail}>{sources.length} sources</Text></View></View>
    <SectionTitle title="Income sources" action="Edit" c={c} />
    <Surface c={c} style={styles.listCard}>{sources.map((source) => <View key={source.id} style={styles.incomeSourceRow}><View style={[styles.budgetIcon, { backgroundColor: c.mintSoft }]}><Icon name="briefcase-outline" color={c.mint} size={20} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{source.name}</Text><Text style={[styles.caption, { color: c.secondary }]}>{source.creditDay ? `Expected on day ${source.creditDay}` : 'No expected credit date'}{source.gross !== null ? ` · Gross ${formatCurrency(source.gross)}` : ''}{source.deductions ? ` · Deductions ${formatCurrency(source.deductions)}` : ''}</Text></View><Text style={[styles.incomeSourceAmount, { color: c.ink }]}>{formatCurrency(source.net)}</Text></View>)}{!sources.length ? <Text style={[styles.caption, { color: c.secondary, padding: 16 }]}>Add a recurring salary or income profile to track expected dates.</Text> : null}</Surface>
    <SectionTitle title="Recent income" c={c} />
    <Surface c={c} style={styles.listCard}>{incomeTransactions.map((transaction) => <TransactionRow key={transaction.id} item={transaction} c={c} onPress={() => {}} />)}{!incomeTransactions.length ? <Text style={[styles.caption, { color: c.secondary, padding: 16 }]}>Income entries will appear here as you add them.</Text> : null}</Surface>
    <View style={[styles.reminderNote, { backgroundColor: c.accentSoft }]}><Icon name="information-circle-outline" color={c.accent} size={19} /><Text style={[styles.insightNoteText, { color: c.ink }]}>Income profiles and expected entries are stored locally alongside your ledger.</Text></View>
  </>;
}

function MoreMenu({ c, onOpen, onPlan }: { c: typeof colors.light; onOpen: (route: MoreRoute) => void; onPlan: (section: PlanSection) => void }) {
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <View style={styles.topRow}><View><Text style={[styles.eyebrow, { color: c.accent }]}>YOUR MONEY TOOLKIT</Text><Text style={[styles.title, { color: c.ink }]}>More</Text></View><View style={[styles.avatar, { backgroundColor: c.accentSoft }]}><Text style={[styles.avatarText, { color: c.accent }]}>A</Text></View></View>
    <Pressable onPress={() => onOpen('Setup')} accessibilityRole="button"><Surface c={c} style={styles.profileCard}><View style={[styles.profileAvatar, { backgroundColor: c.accentSoft }]}><Text style={[styles.avatarText, { color: c.accent }]}>A</Text></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>Your finance space</Text><Text style={[styles.caption, { color: c.secondary }]}>Private, on this device</Text></View><Icon name="chevron-forward" color={c.tertiary} size={20} /></Surface></Pressable>
    <Text style={[styles.sectionEyebrow, { color: c.tertiary }]}>PLANNING</Text>
    <Surface c={c} style={styles.moreList}>
      <MoreRow icon="person-circle-outline" title="Setup & accounts" detail="Accounts, cards, and first-time setup" tone="violet" c={c} onPress={() => onOpen('Setup')} />
      <MoreRow icon="calendar-outline" title="EMIs & loans" detail="3 upcoming commitments" tone="blue" c={c} onPress={() => onPlan('EMIs')} />
      <MoreRow icon="wallet-outline" title="Income & salary" detail="Next salary expected 5 Dec" tone="mint" c={c} onPress={() => onPlan('Income')} />
      <MoreRow icon="notifications-outline" title="Alerts center" detail="Budgets, due dates, and reminders" tone="amber" c={c} onPress={() => onOpen('Alerts')} />
    </Surface>
    <Text style={[styles.sectionEyebrow, { color: c.tertiary, marginTop: 16 }]}>PERSONALIZE</Text>
    <Surface c={c} style={styles.moreList}>
      <MoreRow icon="pricetags-outline" title="Categories & rules" detail="Manage labels and merchant matches" tone="violet" c={c} onPress={() => onOpen('Categories')} />
      <MoreRow icon="chatbubbles-outline" title="Bank messages" detail="Review parsed and unparsed SMS" tone="blue" c={c} onPress={() => onOpen('Messages')} />
      <MoreRow icon="settings-outline" title="Settings" detail="Privacy, security, and preferences" tone="mint" c={c} onPress={() => onOpen('Settings')} />
    </Surface>
    <View style={[styles.localNote, { backgroundColor: c.accentSoft }]}><Icon name="lock-closed-outline" color={c.accent} size={18} /><Text style={[styles.caption, { color: c.ink, flex: 1 }]}>Your spending details stay on this device.</Text></View>
  </ScrollView>;
}

function SetupScreen({ c, onBack, onConnect, onPlan, onChanged }: { c: typeof colors.light; onBack: () => void; onConnect: () => void; onPlan: (section: PlanSection) => void; onChanged: () => void }) {
  const [accountSheetVisible, setAccountSheetVisible] = useState(false);
  const accounts = getAccountRepository().getAll();
  const hasIncome = getIncomeRepository().getAll().length > 0;
  const hasBudget = getBudgetRepository().getAll().length > 0;
  const steps = [
    { title: 'Connect transaction alerts', detail: 'Read bank SMS on this device', icon: 'chatbubble-ellipses-outline' as const, done: false, action: onConnect },
    { title: 'Add accounts and cards', detail: accounts.length ? `${accounts.length} saved account${accounts.length === 1 ? '' : 's'}` : 'Optional; account details stay local', icon: 'card-outline' as const, done: accounts.length > 0, action: () => setAccountSheetVisible(true) },
    { title: 'Set salary details', detail: hasIncome ? 'Income profile saved' : 'Set an expected salary and credit date', icon: 'wallet-outline' as const, done: hasIncome, action: () => onPlan('Income') },
    { title: 'Choose your first budgets', detail: hasBudget ? 'Budget limits saved' : 'Add daily, weekly, or monthly limits', icon: 'pie-chart-outline' as const, done: hasBudget, action: () => onPlan('Budgets') },
  ];
  const completed = steps.filter((step) => step.done).length;
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <PageHeader title="Setup & accounts" eyebrow="A GOOD PLACE TO START" c={c} onBack={onBack} />
    <View style={[styles.setupHero, { backgroundColor: c.ink }]}><View style={[styles.setupOrb, { backgroundColor: c.accent }]}><Icon name="sparkles-outline" color={c.ink} size={25} /></View><Text style={styles.setupTitle}>A clearer picture starts here.</Text><Text style={styles.setupBody}>A few details help your budgets account for what comes in and what is already committed.</Text><View style={[styles.setupTrack, { backgroundColor: 'rgba(255,255,255,0.18)' }]}><View style={[styles.setupFill, { backgroundColor: c.accent, width: `${completed / steps.length * 100}%` }]} /></View><Text style={styles.setupFoot}>{completed} of {steps.length} steps ready</Text></View>
    <SectionTitle title="Your setup" c={c} />
    <Surface c={c} style={styles.moreList}>{steps.map((step) => <Pressable key={step.title} onPress={step.action} style={styles.setupRow} accessibilityRole="button"><View style={[styles.setupStepIcon, { backgroundColor: step.done ? c.accentSoft : c.amberSoft }]}><Icon name={step.done ? 'checkmark' : step.icon} color={step.done ? c.accent : c.amber} size={18} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{step.title}</Text><Text style={[styles.caption, { color: c.secondary }]}>{step.detail}</Text></View><Icon name="chevron-forward" color={c.tertiary} size={19} /></Pressable>)}</Surface>
    {accounts.map((account) => <Surface key={account.id} c={c} style={styles.alertCard}><View style={[styles.moreIcon, { backgroundColor: c.blueSoft }]}><Icon name="card-outline" color={c.blue} size={19} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{account.name}</Text><Text style={[styles.caption, { color: c.secondary }]}>{account.type.replace('_', ' ')}{account.last4 ? ` · •••• ${account.last4}` : ''}</Text></View></Surface>)}
    <AccountEntrySheet visible={accountSheetVisible} onClose={() => setAccountSheetVisible(false)} onSaved={() => { setAccountSheetVisible(false); onChanged(); }} c={c} />
  </ScrollView>;
}

function MoreRow({ icon, title, detail, tone, c, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string; tone: Tone; c: typeof colors.light; onPress: () => void }) {
  const soft = c[`${tone}Soft` as keyof typeof c] as string;
  return <Pressable onPress={onPress} style={styles.moreRow} accessibilityRole="button"><View style={[styles.moreIcon, { backgroundColor: soft }]}><Icon name={icon} color={c[tone] as string} size={19} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{title}</Text><Text style={[styles.caption, { color: c.secondary }]}>{detail}</Text></View><Icon name="chevron-forward" color={c.tertiary} size={19} /></Pressable>;
}

function AlertsCenter({ c, onBack }: { c: typeof colors.light; onBack: () => void }) {
  const notifications = getNotificationRepository();
  const [, setNotificationRevision] = useState(0);
  const [budgetAlerts, setBudgetAlerts] = useState(() => notifications.getSetting('budget_alerts_enabled', true));
  const [hardLimit, setHardLimit] = useState(() => notifications.getSetting('hard_limit_enabled', false));
  const alerts = notifications.getAll();
  const updateSetting = (key: string, setter: (value: boolean) => void) => (value: boolean) => {
    try {
      notifications.setSetting(key, value);
      setter(value);
    } catch (error) {
      console.error('[Settings] Could not save alert preference', error);
      Alert.alert('Could not save setting', 'Please try again.');
    }
  };
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <PageHeader title="Alerts center" eyebrow="STAY IN THE LOOP" c={c} onBack={onBack} />
    <Surface c={c} style={styles.alertSettings}>
      <SettingsToggle icon="pie-chart-outline" title="Budget thresholds" detail="Notify at 50%, 80%, and 100%" value={budgetAlerts} onValueChange={updateSetting('budget_alerts_enabled', setBudgetAlerts)} c={c} />
      <View style={[styles.loanDivider, { backgroundColor: c.line }]} />
      <SettingsToggle icon="alert-circle-outline" title="Hard-limit warning" detail="Warn when a budget limit is reached" value={hardLimit} onValueChange={updateSetting('hard_limit_enabled', setHardLimit)} c={c} />
      <View style={[styles.loanDivider, { backgroundColor: c.line }]} />
      <SettingsRow icon="calendar-outline" title="EMI reminders" detail="Reminder scheduling is not connected yet" c={c} onPress={() => Alert.alert('EMI reminders', 'Scheduled EMI reminder notifications are not available in this build yet.')} />
      <View style={[styles.loanDivider, { backgroundColor: c.line }]} />
      <SettingsRow icon="moon-outline" title="Quiet hours" detail="Quiet-hour delivery controls are not connected yet" c={c} onPress={() => Alert.alert('Quiet hours', 'Quiet-hour notification scheduling is not available in this build yet.')} />
    </Surface>
    <View style={styles.sectionTitle}><Text style={[styles.sectionHeading, { color: c.ink }]}>Recent alerts</Text><Text style={[styles.caption, { color: c.secondary }]}>{alerts.filter((item) => !item.readAt).length} unread</Text></View>
    {alerts.map((alert) => <Pressable key={alert.id} onPress={() => { notifications.markRead(alert.id); setNotificationRevision((revision) => revision + 1); }} accessibilityRole="button"><Surface c={c} style={styles.alertCard}><View style={[styles.moreIcon, { backgroundColor: alert.type === 'budget_alert' ? c.amberSoft : c.accentSoft }]}><Icon name={alert.type === 'budget_alert' ? 'warning-outline' : 'notifications-outline'} color={alert.type === 'budget_alert' ? c.amber : c.accent} size={19} /></View><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{alert.title}</Text><Text style={[styles.caption, { color: c.secondary }]}>{alert.body ?? ''}</Text><Text style={[styles.caption, { color: c.tertiary, marginTop: 4 }]}>{new Date(alert.createdAt).toLocaleString('en-IN')}</Text></View></Surface></Pressable>)}
    {!alerts.length ? <EmptyState c={c} /> : null}
  </ScrollView>;
}

function CategoriesScreen({ c, onBack, onChanged }: { c: typeof colors.light; onBack: () => void; onChanged: () => void }) {
  const [categorySheetVisible, setCategorySheetVisible] = useState(false);
  const [ruleSheetVisible, setRuleSheetVisible] = useState(false);
  const categories = getCategoryRepository().getAll();
  const rules = getCategoryRepository().getMerchantRules();
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <PageHeader title="Categories & rules" eyebrow="MAKE IT YOURS" c={c} onBack={onBack} />
    <View style={[styles.ruleIntro, { backgroundColor: c.accentSoft }]}><Icon name="sparkles-outline" color={c.accent} size={20} /><Text style={[styles.caption, { color: c.ink, flex: 1 }]}>Merchant rules and category choices stay on this device.</Text></View>
    <SectionTitle title="Your categories" action="Add" onPress={() => setCategorySheetVisible(true)} c={c} />
    <Surface c={c} style={styles.moreList}>{categories.map((item) => <MoreRow key={item.id} icon="pricetag-outline" title={item.name} detail={item.kind === 'both' ? 'Income and spending' : item.kind} tone={item.kind === 'income' ? 'mint' : 'blue'} c={c} onPress={() => {}} />)}</Surface>
    <View style={styles.sectionTitle}><Text style={[styles.sectionHeading, { color: c.ink }]}>Merchant rules</Text><Pressable onPress={() => setRuleSheetVisible(true)} accessibilityRole="button"><Text style={[styles.link, { color: c.accent }]}>Add rule</Text></Pressable></View>
    <Surface c={c} style={styles.listCard}>{rules.map((rule) => <View key={rule.pattern} style={styles.ruleCard}><View style={[styles.ruleTag, { backgroundColor: c.blueSoft }]}><Text style={[styles.chipText, { color: c.blue }]}>{rule.pattern.toUpperCase()}</Text></View><Icon name="arrow-forward" color={c.tertiary} size={16} /><View style={[styles.ruleTag, { backgroundColor: c.accentSoft }]}><Text style={[styles.chipText, { color: c.accent }]}>{rule.category.toUpperCase()}</Text></View></View>)}{!rules.length ? <Text style={[styles.caption, { color: c.secondary, padding: 16 }]}>Add a merchant rule to automatically categorize future SMS transactions.</Text> : null}</Surface>
    <CategoryRuleSheet mode="category" visible={categorySheetVisible} categories={categories.map((item) => item.name)} onClose={() => setCategorySheetVisible(false)} onSaved={() => { setCategorySheetVisible(false); onChanged(); }} c={c} />
    <CategoryRuleSheet mode="rule" visible={ruleSheetVisible} categories={categories.filter((item) => item.kind !== 'income').map((item) => item.name)} onClose={() => setRuleSheetVisible(false)} onSaved={() => { setRuleSheetVisible(false); onChanged(); }} c={c} />
  </ScrollView>;
}

function CategoryRuleSheet({ mode, visible, categories, onClose, onSaved, c }: { mode: 'category' | 'rule'; visible: boolean; categories: string[]; onClose: () => void; onSaved: () => void; c: typeof colors.light }) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState(categories[0] ?? '');
  const [kind, setKind] = useState<'expense' | 'income' | 'both'>('expense');
  useEffect(() => {
    if (categories.length && !categories.includes(category)) setCategory(categories[0]);
  }, [categories, category]);
  const save = () => {
    try {
      if (mode === 'category') getCategoryRepository().create(name, kind);
      else getCategoryRepository().saveMerchantRule(name, category);
      setName('');
      onSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Please try again.';
      Alert.alert(mode === 'category' ? 'Could not add category' : 'Could not save rule', message);
    }
  };
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}><View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}><View style={[styles.sheet, { backgroundColor: c.elevated }]}><View style={[styles.grabber, { backgroundColor: c.line }]} /><Text style={[styles.sheetTitle, { color: c.ink }]}>{mode === 'category' ? 'Add a category' : 'Add a merchant rule'}</Text><Text style={[styles.fieldLabel, { color: c.secondary }]}>{mode === 'category' ? 'CATEGORY NAME' : 'MERCHANT NAME OR TEXT'}</Text><TextInput value={name} onChangeText={setName} placeholder={mode === 'category' ? 'e.g. Pet care' : 'e.g. Swiggy'} placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} />{mode === 'category' ? <View style={styles.periodSelector}>{(['expense', 'income', 'both'] as const).map((value) => <FilterChip key={value} label={value} active={kind === value} onPress={() => setKind(value)} c={c} />)}</View> : <><Text style={[styles.fieldLabel, { color: c.secondary }]}>CATEGORY</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.annotationCategories}>{categories.map((value) => <FilterChip key={value} label={value} active={category === value} onPress={() => setCategory(value)} c={c} />)}</ScrollView></>}<Pressable onPress={save} style={[styles.primaryButton, { backgroundColor: c.accent }]} accessibilityRole="button"><Text style={styles.primaryButtonText}>{mode === 'category' ? 'Save category' : 'Save rule'}</Text></Pressable><Pressable onPress={onClose} style={styles.cancelButton}><Text style={[styles.cancelText, { color: c.secondary }]}>Cancel</Text></Pressable></View></View></Modal>;
}

function PageHeader({ title, eyebrow, c, onBack }: { title: string; eyebrow: string; c: typeof colors.light; onBack: () => void }) {
  return <View style={styles.pageHeader}><Pressable onPress={onBack} style={[styles.roundButton, { backgroundColor: c.elevated, borderColor: c.line }]} accessibilityRole="button" accessibilityLabel="Back to More"><Icon name="arrow-back" color={c.ink} size={20} /></Pressable><View style={styles.pageHeaderCopy}><Text style={[styles.eyebrow, { color: c.accent }]}>{eyebrow}</Text><Text style={[styles.pageTitle, { color: c.ink }]}>{title}</Text></View></View>;
}

function Settings({ c, onConnect, onBack }: { c: typeof colors.light; onConnect: () => void; onBack: () => void }) {
  const [notifications, setNotifications] = useState(() => getNotificationRepository().getSetting('budget_alerts_enabled', true));
  const updateNotifications = (enabled: boolean) => {
    try {
      getNotificationRepository().setSetting('budget_alerts_enabled', enabled);
      setNotifications(enabled);
    } catch (error) {
      console.error('[Settings] Could not save notification preference', error);
      Alert.alert('Could not save setting', 'Please try again.');
    }
  };
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <PageHeader title="Settings" eyebrow="PRIVATE BY DEFAULT" c={c} onBack={onBack} />
    <View style={[styles.privacyBanner, { backgroundColor: c.accentSoft }]}><Icon name="lock-closed-outline" color={c.accent} size={22} /><View style={styles.privacyCopy}><Text style={[styles.privacyTitle, { color: c.ink }]}>Your data stays on this device</Text><Text style={[styles.caption, { color: c.secondary }]}>No account. No cloud. No tracking.</Text></View></View>
    <SettingsGroup title="Data connection" c={c}>
      <SettingsRow icon="chatbubble-ellipses-outline" title="Bank SMS" detail="Manage SMS permissions" c={c} onPress={onConnect} />
      <SettingsRow icon="people-outline" title="Tracked senders" detail="Sender selection is not connected yet" c={c} onPress={() => Alert.alert('Sender selection', 'Sender selection is not available in this build yet.')} />
      <SettingsRow icon="download-outline" title="Export data" detail="CSV export is not connected yet" c={c} onPress={() => Alert.alert('Export data', 'CSV file export is not available in this build yet.')} />
    </SettingsGroup>
    <SettingsGroup title="Protection" c={c}>
      <SettingsRow icon="finger-print-outline" title="Biometric lock" detail="Not configured yet" c={c} onPress={() => Alert.alert('Biometric lock', 'Biometric and PIN app locking are not connected in this build yet.')} />
      <SettingsRow icon="keypad-outline" title="PIN fallback" detail="Not configured" c={c} onPress={() => Alert.alert('PIN fallback', 'PIN app locking is not connected in this build yet.')} />
    </SettingsGroup>
    <SettingsGroup title="Preferences" c={c}>
      <SettingsToggle icon="notifications-outline" title="Budget notifications" detail="Notify at the saved budget thresholds" value={notifications} onValueChange={updateNotifications} c={c} />
      <SettingsRow icon="phone-portrait-outline" title="Appearance" detail="Follows system" c={c} onPress={() => Alert.alert('Appearance', 'The app follows your Android system light or dark theme.')} />
    </SettingsGroup>
    <Text style={[styles.version, { color: c.tertiary }]}>Spendwise · Offline-first personal finance</Text>
  </ScrollView>;
}

function SettingsGroup({ title, children, c }: { title: string; children: React.ReactNode; c: typeof colors.light }) {
  return <View style={styles.settingsGroup}><Text style={[styles.sectionEyebrow, { color: c.tertiary }]}>{title.toUpperCase()}</Text><Surface c={c} style={styles.listCard}>{children}</Surface></View>;
}

function SettingsRow({ icon, title, detail, c, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string; c: typeof colors.light; onPress: () => void }) {
  return <Pressable onPress={onPress} style={styles.settingsRow} accessibilityRole="button"><View style={[styles.settingsIcon, { backgroundColor: c.canvas }]}><Icon name={icon} color={c.secondary} size={19} /></View><View style={styles.settingsCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{title}</Text><Text style={[styles.caption, { color: c.secondary }]}>{detail}</Text></View><Icon name="chevron-forward" color={c.tertiary} size={18} /></Pressable>;
}

function SettingsToggle({ icon, title, detail, value, onValueChange, c }: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string; value: boolean; onValueChange: (value: boolean) => void; c: typeof colors.light }) {
  return <View style={styles.settingsRow}><View style={[styles.settingsIcon, { backgroundColor: c.canvas }]}><Icon name={icon} color={c.secondary} size={19} /></View><View style={styles.settingsCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>{title}</Text><Text style={[styles.caption, { color: c.secondary }]}>{detail}</Text></View><Switch value={value} onValueChange={onValueChange} trackColor={{ false: c.line, true: c.accent }} thumbColor="#FFFFFF" accessibilityLabel={title} /></View>;
}

function ConnectModal({ visible, onClose, c }: { visible: boolean; onClose: () => void; c: typeof colors.light }) {
  const [permissionState, setPermissionState] = useState<'idle' | 'granted' | 'blocked'>('idle');
  const [trackingStart, setTrackingStart] = useState<SmsTrackingStart>(
    () => getRawSmsRepository().getTrackingStartMode() ?? 'current_month',
  );
  const [working, setWorking] = useState(false);
  const requestSmsAccess = async () => {
    if (working) return;
    setWorking(true);
    try {
      const hasReadPermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
      const hasReceivePermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
      if (!hasReadPermission || !hasReceivePermission) {
        const result = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.READ_SMS,
          PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
        ]);
        const granted = Object.values(result).every((value) => value === PermissionsAndroid.RESULTS.GRANTED);
        if (!granted) {
          setPermissionState('blocked');
          return;
        }
      }
      const startEpoch = getSmsTrackingStartEpoch(trackingStart);
      const rawSmsRepository = getRawSmsRepository();
      rawSmsRepository.setTrackingSinceEpoch(startEpoch);
      rawSmsRepository.setTrackingStartMode(trackingStart);
      rawSmsRepository.setLastProcessedEpoch(startEpoch);
      await setSmsInboxScanSince(startEpoch);
      await notifee.requestPermission();
      await startSmsBackgroundSync();
      await drainNativeSmsQueue(startEpoch);
      await scanAndIngestSmsInbox(startEpoch);
      setPermissionState('granted');
    } catch (error) {
      console.error('[SMS] Could not enable bank-message capture', error);
      Alert.alert('SMS setup failed', 'The app could not start SMS capture. Check the permissions and try again.');
    } finally {
      setWorking(false);
    }
  };
  const monthLabel = new Date().toLocaleDateString('en-IN', { month: 'long' });
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}><View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}><View style={[styles.sheet, { backgroundColor: c.elevated }]}><View style={[styles.grabber, { backgroundColor: c.line }]} /><View style={[styles.sheetIcon, { backgroundColor: c.accentSoft }]}><Icon name={permissionState === 'granted' ? 'checkmark-circle-outline' : 'shield-checkmark-outline'} color={c.accent} size={28} /></View><Text style={[styles.sheetTitle, { color: c.ink }]}>{permissionState === 'granted' ? 'Tracking is ready' : 'Connect bank SMS'}</Text><Text style={[styles.sheetBody, { color: c.secondary }]}>{permissionState === 'granted' ? 'Your tracking preference is saved on this device. You can change it here any time.' : 'Choose when to begin. Only transaction alerts from selected bank senders are read, and everything stays on this device.'}</Text>
    <Text style={[styles.fieldLabel, { color: c.secondary }]}>START IMPORTING</Text>
    <Pressable onPress={() => setTrackingStart('current_month')} style={[styles.trackingChoice, { backgroundColor: c.canvas, borderColor: trackingStart === 'current_month' ? c.accent : c.line }]} accessibilityRole="radio" accessibilityState={{ selected: trackingStart === 'current_month' }}>
      <View style={[styles.trackingRadio, { borderColor: trackingStart === 'current_month' ? c.accent : c.tertiary }]}>{trackingStart === 'current_month' ? <View style={[styles.trackingRadioSelected, { backgroundColor: c.accent }]} /> : null}</View>
      <View style={styles.settingsCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>Import this month</Text><Text style={[styles.caption, { color: c.secondary }]}>Include matching bank transactions from 1 {monthLabel} onward.</Text></View>
    </Pressable>
    <Pressable onPress={() => setTrackingStart('from_now')} style={[styles.trackingChoice, { backgroundColor: c.canvas, borderColor: trackingStart === 'from_now' ? c.accent : c.line }]} accessibilityRole="radio" accessibilityState={{ selected: trackingStart === 'from_now' }}>
      <View style={[styles.trackingRadio, { borderColor: trackingStart === 'from_now' ? c.accent : c.tertiary }]}>{trackingStart === 'from_now' ? <View style={[styles.trackingRadioSelected, { backgroundColor: c.accent }]} /> : null}</View>
      <View style={styles.settingsCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>Start from now on</Text><Text style={[styles.caption, { color: c.secondary }]}>Skip older messages and track new transactions only.</Text></View>
    </Pressable>
    {permissionState === 'blocked' ? <View style={[styles.permissionNote, { backgroundColor: c.coralSoft }]}><Icon name="warning-outline" color={c.coral} size={20} /><Text style={[styles.caption, { color: c.secondary, flex: 1 }]}>SMS access was not granted. Allow it in Android Settings, then try again.</Text></View> : null}
    <Pressable disabled={working} style={[styles.primaryButton, { backgroundColor: c.accent, opacity: working ? 0.65 : 1 }]} onPress={requestSmsAccess}><Text style={styles.primaryButtonText}>{working ? 'Starting…' : permissionState === 'granted' ? 'Apply tracking choice' : 'Allow SMS and start'}</Text>{!working ? <Icon name="arrow-forward" color="#FFFFFF" size={18} /> : null}</Pressable>
    <Pressable onPress={onClose} style={styles.cancelButton}><Text style={[styles.cancelText, { color: c.secondary }]}>{permissionState === 'granted' ? 'Done' : 'Not now'}</Text></Pressable>
  </View></View></Modal>;
}

function TransactionDetailSheet({ transaction, onClose, onSaved, c }: { transaction: Transaction | null; onClose: () => void; onSaved: () => void; c: typeof colors.light }) {
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const [category, setCategory] = useState<Category>('Food');
  const [alwaysCategorize, setAlwaysCategorize] = useState(false);
  useEffect(() => {
    if (transaction) {
      setMerchant(transaction.merchant);
      setNote(transaction.record.description ?? '');
      setCategory(transaction.record.category);
      setAlwaysCategorize(false);
    }
  }, [transaction]);
  if (!transaction) return null;
  const save = async () => {
    try {
      await getExpenseDataSource().updateTransaction(transaction.id, {
        merchant: merchant.trim() || transaction.merchant,
        category,
        description: note.trim(),
        categorySource: 'user',
        promptState: 'answered',
      });
      void notifyCrossedBudgetThresholds().catch((error: unknown) => console.error('[Budget] Could not update budget alerts', error));
      if (alwaysCategorize && merchant.trim()) getCategoryRepository().saveMerchantRule(merchant, category);
      onSaved();
    } catch (error) {
      console.error('[Ledger] Could not update transaction', error);
      Alert.alert('Could not save changes', 'Please try again.');
    }
  };
  const remove = () => Alert.alert('Delete transaction?', 'This transaction will be removed from your ledger.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => {
      void getExpenseDataSource().deleteTransaction(transaction.id).then(onSaved).catch((error: unknown) => {
        console.error('[Ledger] Could not delete transaction', error);
        Alert.alert('Could not delete transaction', 'Please try again.');
      });
    } },
  ]);
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}>
      <ScrollView style={[styles.detailSheet, { backgroundColor: c.elevated }]} contentContainerStyle={styles.detailSheetContent} keyboardShouldPersistTaps="handled">
        <View style={[styles.grabber, { backgroundColor: c.line }]} />
        <View style={styles.detailAmountRow}><View style={[styles.transactionIcon, { backgroundColor: c[`${transaction.tone}Soft` as keyof typeof c] as string }]}><Icon name={transaction.icon} color={c[transaction.tone] as string} size={22} /></View><View style={styles.budgetCopy}><Text style={[styles.sheetTitle, { color: c.ink, marginBottom: 2 }]}>{transaction.merchant}</Text><Text style={[styles.caption, { color: c.secondary }]}>{transaction.time}</Text></View><Amount value={transaction.amount} type={transaction.type} c={c} size={19} /></View>
        <Surface c={c} style={styles.detailInfo}><DetailInfo label="ACCOUNT" value={transaction.bank} c={c} /><DetailInfo label="TYPE" value={transaction.type === 'debit' ? 'Expense' : 'Income'} c={c} /><DetailInfo label="DATE" value={transaction.time.split(' · ')[0]} c={c} /></Surface>
        <Text style={[styles.fieldLabel, { color: c.secondary }]}>MERCHANT</Text>
        <TextInput value={merchant} onChangeText={setMerchant} placeholder="Merchant name" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} accessibilityLabel="Merchant" />
        <Text style={[styles.fieldLabel, { color: c.secondary }]}>CATEGORY</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.annotationCategories}>{annotationCategories.map((item) => <Pressable key={item} onPress={() => setCategory(item)} style={[styles.annotationChip, { backgroundColor: category === item ? c.ink : c.canvas, borderColor: category === item ? c.ink : c.line }]} accessibilityRole="button" accessibilityState={{ selected: category === item }}><Text style={[styles.chipText, { color: category === item ? c.canvas : c.secondary }]}>{item}</Text></Pressable>)}</ScrollView>
        <Text style={[styles.fieldLabel, { color: c.secondary }]}>NOTE</Text>
        <TextInput value={note} onChangeText={setNote} placeholder="Add a note about this transaction" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} />
        <View style={styles.settingsRow}><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>Always use for this merchant</Text><Text style={[styles.caption, { color: c.secondary }]}>Save a local categorization rule</Text></View><Switch value={alwaysCategorize} onValueChange={setAlwaysCategorize} trackColor={{ true: c.accent }} /></View>
        <Pressable onPress={save} style={[styles.primaryButton, { backgroundColor: c.accent }]} accessibilityRole="button"><Text style={styles.primaryButtonText}>Save changes</Text></Pressable>
        <Pressable onPress={remove} style={styles.cancelButton} accessibilityRole="button"><Text style={[styles.cancelText, { color: c.coral }]}>Delete transaction</Text></Pressable>
      </ScrollView>
    </View>
  </Modal>;
}

function DetailInfo({ label, value, c }: { label: string; value: string; c: typeof colors.light }) {
  return <View style={styles.detailInfoCell}><Text style={[styles.cardLabel, { color: c.secondary }]}>{label}</Text><Text style={[styles.detailInfoValue, { color: c.ink }]}>{value}</Text></View>;
}

function QuickAddSheet({ visible, onClose, onSaved, c }: { visible: boolean; onClose: () => void; onSaved: () => void; c: typeof colors.light }) {
  const [kind, setKind] = useState<'Expense' | 'Income'>('Expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Food');
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const choices = kind === 'Expense' ? ['Food', 'Travel', 'Bills', 'Shopping'] : ['Salary', 'Freelance', 'Other'];
  const numericAmount = Number(amount.replace(/,/g, ''));
  const canSave = Number.isFinite(numericAmount) && numericAmount > 0 && merchant.trim().length > 0;
  const save = async () => {
    if (!canSave) return;
    try {
      const timestamp = Date.now();
      await getExpenseDataSource().saveTransaction({
        smsId: null,
        amount: numericAmount,
        currency: 'INR',
        type: kind === 'Expense' ? 'debit' : 'credit',
        category: category as Category,
        merchant: merchant.trim(),
        description: note.trim() || undefined,
        date: new Date(timestamp).toISOString(),
        timestamp,
        source: 'manual',
        categorySource: 'user',
        promptState: 'answered',
      });
      if (kind === 'Expense') {
        void notifyCrossedBudgetThresholds().catch((error: unknown) => console.error('[Budget] Could not notify crossed budget thresholds', error));
      }
      setAmount('');
      setMerchant('');
      setNote('');
      setKind('Expense');
      setCategory('Food');
      onSaved();
    } catch (error) {
      console.error('[Ledger] Could not save manual transaction', error);
      Alert.alert('Could not save entry', 'Check the amount and try again.');
    }
  };
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}>
      <View style={[styles.sheet, { backgroundColor: c.elevated }]}>
        <View style={[styles.grabber, { backgroundColor: c.line }]} />
        <Text style={[styles.sheetTitle, { color: c.ink }]}>Add an entry</Text>
        <Text style={[styles.sheetBody, { color: c.secondary }]}>A quick note for something not yet in your ledger.</Text>
        <View style={styles.periodSelector}>{(['Expense', 'Income'] as const).map((value) => <FilterChip key={value} label={value} active={kind === value} onPress={() => { setKind(value); setCategory(value === 'Expense' ? 'Food' : 'Salary'); }} c={c} />)}</View>
        <Text style={[styles.fieldLabel, { color: c.secondary }]}>AMOUNT</Text>
        <View style={[styles.annotationInput, styles.amountInput, { backgroundColor: c.canvas, borderColor: c.line }]}><Text style={[styles.amountCurrency, { color: c.secondary }]}>₹</Text><TextInput value={amount} onChangeText={setAmount} placeholder="0" placeholderTextColor={c.tertiary} keyboardType="decimal-pad" style={[styles.amountField, { color: c.ink }]} accessibilityLabel="Amount in rupees" /></View>
        <Text style={[styles.fieldLabel, { color: c.secondary }]}>MERCHANT</Text>
        <TextInput value={merchant} onChangeText={setMerchant} placeholder="e.g. groceries, rent, lunch" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} accessibilityLabel="Merchant" />
        <Text style={[styles.fieldLabel, { color: c.secondary }]}>CATEGORY</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.annotationCategories}>{choices.map((item) => <Pressable key={item} onPress={() => setCategory(item)} style={[styles.annotationChip, { backgroundColor: category === item ? c.ink : c.canvas, borderColor: category === item ? c.ink : c.line }]} accessibilityRole="button" accessibilityState={{ selected: category === item }}><Text style={[styles.chipText, { color: category === item ? c.canvas : c.secondary }]}>{item}</Text></Pressable>)}</ScrollView>
        <TextInput value={note} onChangeText={setNote} placeholder="What was it for? (optional)" placeholderTextColor={c.tertiary} style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]} accessibilityLabel="Note" />
        <Pressable onPress={save} disabled={!canSave} style={[styles.primaryButton, { backgroundColor: c.accent, opacity: canSave ? 1 : 0.45 }]} accessibilityRole="button"><Text style={styles.primaryButtonText}>Save entry</Text></Pressable>
        <Pressable onPress={onClose} style={styles.cancelButton}><Text style={[styles.cancelText, { color: c.secondary }]}>Cancel</Text></Pressable>
      </View>
    </View>
  </Modal>;
}

const annotationCategories: Category[] = ['Food', 'Travel', 'Bills', 'Shopping', 'Groceries', 'Entertainment', 'Health', 'Education', 'Other'];

function TransactionCheckIn({
  transaction,
  onClose,
  c,
}: {
  transaction: StoredTransaction | null;
  onClose: () => void;
  c: typeof colors.light;
}) {
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState<Category>('Other');
  const [alwaysCategorize, setAlwaysCategorize] = useState(false);

  useEffect(() => {
    if (transaction) {
      setMerchant(transaction.merchant === 'Unknown merchant' ? '' : transaction.merchant);
      setCategory(transaction.category);
      setAlwaysCategorize(false);
    }
  }, [transaction]);

  if (!transaction) return null;
  const isCredit = transaction.type === 'credit';
  const save = () => {
    const trimmedMerchant = merchant.trim();
    if (!trimmedMerchant) return;
    getPromptRepository().recordCategory(transaction, category, trimmedMerchant);
    void notifyCrossedBudgetThresholds().catch((error: unknown) => console.error('[Budget] Could not update budget alerts', error));
    if (alwaysCategorize) getCategoryRepository().saveMerchantRule(trimmedMerchant, category);
    onClose();
  };
  const neverAsk = () => {
    getPromptRepository().neverAskForMerchant(transaction);
    onClose();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.modalBackdrop, { backgroundColor: c.overlay }]}>
        <View style={[styles.sheet, { backgroundColor: c.elevated }]}>
          <View style={[styles.grabber, { backgroundColor: c.line }]} />
          <View style={[styles.checkInIcon, { backgroundColor: isCredit ? c.mintSoft : c.coralSoft }]}>
            <Icon name={isCredit ? 'arrow-down-outline' : 'arrow-up-outline'} color={isCredit ? c.mint : c.coral} size={27} />
          </View>
          <Text style={[styles.sheetTitle, { color: c.ink }]}>What was this for?</Text>
          <Text style={[styles.sheetBody, { color: c.secondary }]}>
            {isCredit ? 'A payment came in' : 'A payment went out'} · {formatCurrency(transaction.amount)}
          </Text>

          <Text style={[styles.fieldLabel, { color: c.secondary }]}>MERCHANT OR NOTE</Text>
          <TextInput
            value={merchant}
            onChangeText={setMerchant}
            placeholder="e.g. groceries, rent, lunch"
            placeholderTextColor={c.tertiary}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={save}
            style={[styles.annotationInput, { color: c.ink, backgroundColor: c.canvas, borderColor: c.line }]}
            accessibilityLabel="Merchant or note"
          />

          <Text style={[styles.fieldLabel, { color: c.secondary }]}>CATEGORY</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.annotationCategories}>
            {annotationCategories.map((item) => {
              const selected = item === category;
              return (
                <Pressable
                  key={item}
                  onPress={() => setCategory(item)}
                  style={[styles.annotationChip, { backgroundColor: selected ? c.ink : c.canvas, borderColor: selected ? c.ink : c.line }]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, { color: selected ? c.canvas : c.secondary }]}>{item}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.settingsRow}><View style={styles.budgetCopy}><Text style={[styles.transactionMerchant, { color: c.ink }]}>Always use for this merchant</Text><Text style={[styles.caption, { color: c.secondary }]}>Save a local rule for future transactions</Text></View><Switch value={alwaysCategorize} onValueChange={setAlwaysCategorize} trackColor={{ true: c.accent }} /></View>

          <Pressable
            onPress={save}
            disabled={!merchant.trim()}
            style={[styles.primaryButton, { backgroundColor: c.accent, opacity: merchant.trim() ? 1 : 0.45 }]}
            accessibilityRole="button"
            accessibilityLabel="Save transaction details"
          >
            <Text style={styles.primaryButtonText}>Save to ledger</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              markTransactionAlreadyAdded(transaction.id);
              onClose();
            }}
            style={styles.cancelButton}
            accessibilityRole="button"
            accessibilityLabel="Mark as already added"
          >
            <Text style={[styles.cancelText, { color: c.accent }]}>Already added</Text>
          </Pressable>
          <Pressable onPress={onClose} style={styles.cancelButton} accessibilityRole="button">
            <Text style={[styles.cancelText, { color: c.secondary }]}>Skip for now</Text>
          </Pressable>
          <Pressable onPress={neverAsk} style={styles.quietAction} accessibilityRole="button">
            <Text style={[styles.quietActionText, { color: c.tertiary }]}>Never ask for this merchant</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const tabItems: Array<{ key: Tab; label: string; icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap }> = [
  { key: 'Home', label: 'Home', icon: 'home-outline', activeIcon: 'home' },
  { key: 'Activity', label: 'Activity', icon: 'list-outline', activeIcon: 'list' },
  { key: 'Plan', label: 'Plan', icon: 'calendar-outline', activeIcon: 'calendar' },
  { key: 'Insights', label: 'Insights', icon: 'analytics-outline', activeIcon: 'analytics' },
  { key: 'More', label: 'More', icon: 'ellipsis-horizontal-circle-outline', activeIcon: 'ellipsis-horizontal-circle' },
];

function AppContent() {
  const scheme = useColorScheme();
  const c = scheme === 'dark' ? colors.dark : colors.light;
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>('Home');
  const [planSection, setPlanSection] = useState<PlanSection>('Budgets');
  const [moreRoute, setMoreRoute] = useState<MoreRoute>('menu');
  const [connectVisible, setConnectVisible] = useState(false);
  const [quickAddVisible, setQuickAddVisible] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [checkInQueue, setCheckInQueue] = useState<StoredTransaction[]>([]);
  const pendingCheckIn = checkInQueue[0] ?? null;
  useEffect(() => subscribeToNewTransactions((transaction) => {
    setDataVersion((version) => version + 1);
    setCheckInQueue((current) => current.some((item) => item.id === transaction.id) ? current : [...current, transaction]);
  }), []);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    let active = true;
    let processing = false;
    const processSms = async () => {
      if (processing || !active) return;
      processing = true;
      try {
        const hasReadPermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
        if (!hasReadPermission) return;
        const rawSmsRepository = getRawSmsRepository();
        const trackingSince = rawSmsRepository.getTrackingSinceEpoch();
        if (trackingSince === null) {
          setConnectVisible(true);
          return;
        }
        await drainNativeSmsQueue(trackingSince);
        await startSmsBackgroundSync();
        const since = Math.max(trackingSince, rawSmsRepository.getLastProcessedEpoch());
        await scanAndIngestSmsInbox(since, trackingSince);
      } catch (error) {
        console.error('[SMS] Could not process bank messages', error);
      } finally {
        processing = false;
      }
    };
    void processSms();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void processSms();
    });
    const inboxSubscription = subscribeToSmsInbox(() => void processSms());
    return () => {
      active = false;
      subscription.remove();
      inboxSubscription.remove();
    };
  }, []);
  const closeCheckIn = () => {
    setCheckInQueue((current) => current.slice(1));
    setDataVersion((version) => version + 1);
  };
  const screen = useMemo(() => {
    if (tab === 'Activity') return <Activity c={c} onQuickAdd={() => setQuickAddVisible(true)} refreshKey={dataVersion} onChanged={() => setDataVersion((version) => version + 1)} />;
    if (tab === 'Insights') return <Insights c={c} />;
    if (tab === 'Plan') return <Plan c={c} section={planSection} onSectionChange={setPlanSection} onAlerts={() => { setTab('More'); setMoreRoute('Alerts'); }} onDataChanged={() => setDataVersion((version) => version + 1)} />;
    if (tab === 'More') {
      if (moreRoute === 'menu') return <MoreMenu c={c} onOpen={setMoreRoute} onPlan={(section) => { setPlanSection(section); setTab('Plan'); }} />;
      if (moreRoute === 'Settings') return <Settings c={c} onConnect={() => setConnectVisible(true)} onBack={() => setMoreRoute('menu')} />;
      if (moreRoute === 'Messages') return <Messages c={c} onBack={() => setMoreRoute('menu')} />;
      if (moreRoute === 'Alerts') return <AlertsCenter c={c} onBack={() => setMoreRoute('menu')} />;
      if (moreRoute === 'Setup') return <SetupScreen c={c} onBack={() => setMoreRoute('menu')} onConnect={() => setConnectVisible(true)} onPlan={(section) => { setPlanSection(section); setTab('Plan'); }} onChanged={() => setDataVersion((version) => version + 1)} />;
      return <CategoriesScreen c={c} onBack={() => setMoreRoute('menu')} onChanged={() => setDataVersion((version) => version + 1)} />;
    }
    return <Dashboard c={c} onNavigate={setTab} onConnect={() => setConnectVisible(true)} onQuickAdd={() => setQuickAddVisible(true)} refreshKey={dataVersion} />;
  }, [c, dataVersion, moreRoute, planSection, tab]);
  return <SafeAreaView edges={['top', 'bottom']} style={[styles.root, { backgroundColor: c.canvas }]}><StatusBar style={scheme === 'dark' ? 'light' : 'dark'} /><View style={[styles.appFrame, width > 600 && styles.wideFrame]}>{screen}</View><View style={[styles.tabBar, { backgroundColor: c.elevated, borderTopColor: c.line }]}>{tabItems.map((item) => { const active = item.key === tab; return <Pressable key={item.key} onPress={() => setTab(item.key)} style={styles.tabItem} accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={`${item.label} tab`}><Icon name={active ? item.activeIcon : item.icon} color={active ? c.accent : c.tertiary} size={22} /><Text style={[styles.tabLabel, { color: active ? c.accent : c.tertiary, fontWeight: active ? '700' : '500' }]}>{item.label}</Text></Pressable>; })}</View><ConnectModal visible={connectVisible} onClose={() => setConnectVisible(false)} c={c} /><QuickAddSheet visible={quickAddVisible} onClose={() => setQuickAddVisible(false)} onSaved={() => { setQuickAddVisible(false); setDataVersion((version) => version + 1); }} c={c} /><TransactionCheckIn transaction={pendingCheckIn} onClose={closeCheckIn} c={c} /></SafeAreaView>;
}

export default function App() {
  return <SafeAreaProvider><AppContent /></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  appFrame: { flex: 1 },
  wideFrame: { maxWidth: 720, width: '100%', alignSelf: 'center' },
  content: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 },
  eyebrow: { fontSize: 11, letterSpacing: 1.2, fontWeight: '800', marginBottom: 6 },
  title: { fontSize: 34, letterSpacing: -1, fontWeight: '800' },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '800' },
  surface: { borderWidth: 1, borderRadius: 22 },
  pulseCard: { padding: 20, marginBottom: 12 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  cardLabel: { fontSize: 11, letterSpacing: 1, fontWeight: '800' },
  balance: { fontSize: 34, fontWeight: '800', letterSpacing: -1, marginTop: 6 },
  monthPill: { borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7 },
  monthPillText: { fontSize: 12, fontWeight: '700' },
  pulseChart: { height: 105, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 22, paddingHorizontal: 4 },
  barWrap: { height: 105, width: '9%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 8, minHeight: 8 },
  chartLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  caption: { fontSize: 12, lineHeight: 17 },
  metricRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  metric: { flex: 1, padding: 15, minHeight: 118 },
  metricIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  metricLabel: { fontSize: 12, marginBottom: 5 },
  metricValue: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5 },
  connectBanner: { minHeight: 78, borderRadius: 22, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 28 },
  connectIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  connectCopy: { flex: 1 },
  connectTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', marginBottom: 3 },
  connectSub: { color: '#CBD3D6', fontSize: 12, lineHeight: 17 },
  sectionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 11 },
  sectionHeading: { fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  link: { fontSize: 13, fontWeight: '700' },
  listCard: { overflow: 'hidden', marginBottom: 12 },
  messageCard: { padding: 14, marginBottom: 10 },
  messageMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  messageSender: { fontSize: 14, fontWeight: '800' },
  messageBubble: { borderRadius: 15, padding: 12 },
  messageBody: { fontSize: 14, lineHeight: 20 },
  messageActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10 },
  transactionRow: { minHeight: 76, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 12 },
  transactionIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  transactionCopy: { flex: 1, minWidth: 0 },
  transactionMerchant: { fontSize: 15, fontWeight: '700', marginBottom: 3 },
  amountCopy: { alignItems: 'flex-end' },
  bottomSpace: { height: 24 },
  tabBar: { height: 76, borderTopWidth: 1, flexDirection: 'row', justifyContent: 'space-around', paddingTop: 8, paddingBottom: 6 },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 52 },
  tabLabel: { fontSize: 11 },
  roundButton: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  searchBox: { height: 48, borderRadius: 15, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 9, marginBottom: 12 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  chips: { gap: 8, paddingBottom: 24 },
  chip: { paddingHorizontal: 15, paddingVertical: 9, borderRadius: 20, borderWidth: 1 },
  chipText: { fontSize: 13, fontWeight: '700' },
  sectionEyebrow: { fontSize: 11, letterSpacing: 1, fontWeight: '800', marginBottom: 9, marginTop: 4 },
  empty: { alignItems: 'center', padding: 40 },
  emptyIcon: { width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  emptyTitle: { fontSize: 17, fontWeight: '800', marginBottom: 5 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  monthSelector: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  monthText: { fontSize: 13, fontWeight: '700' },
  insightHero: { padding: 20, marginBottom: 28 },
  insightTotal: { fontSize: 36, fontWeight: '800', letterSpacing: -1, marginTop: 6 },
  lineChart: { height: 95, marginTop: 19, position: 'relative' },
  lineSegment: { height: 4, borderRadius: 3, position: 'absolute' },
  lineDot: { position: 'absolute', width: 12, height: 12, borderRadius: 6, borderWidth: 3, borderColor: '#FFFFFF' },
  categoryRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 15, gap: 9 },
  categoryDot: { width: 9, height: 9, borderRadius: 5 },
  categoryName: { width: 72, fontSize: 14, fontWeight: '700' },
  categoryTrack: { flex: 1, height: 7, borderRadius: 4, backgroundColor: '#E9EDF0', overflow: 'hidden' },
  categoryFill: { height: '100%', borderRadius: 4 },
  categoryAmount: { width: 65, textAlign: 'right', fontSize: 12, fontWeight: '600' },
  insightNote: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 17, marginTop: 4 },
  insightNoteText: { flex: 1, fontSize: 13, lineHeight: 19 },
  budgetSummary: { padding: 20, borderRadius: 22, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 },
  darkLabel: { color: '#AAB5BA', fontSize: 11, letterSpacing: 1, fontWeight: '800' },
  darkTotal: { color: '#FFFFFF', fontSize: 34, fontWeight: '800', marginTop: 6 },
  summaryRing: { width: 76, height: 76, borderRadius: 38, borderWidth: 5, alignItems: 'center', justifyContent: 'center' },
  ringText: { fontSize: 18, fontWeight: '800' },
  ringLabel: { color: '#AAB5BA', fontSize: 11, marginTop: 1 },
  budgetCard: { padding: 16, marginBottom: 10 },
  budgetTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 15 },
  budgetIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginRight: 11 },
  budgetCopy: { flex: 1 },
  percent: { fontSize: 16, fontWeight: '800' },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4 },
  budgetFoot: { fontSize: 12, marginTop: 9 },
  primaryButton: { minHeight: 50, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 18, marginTop: 8 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  privacyBanner: { borderRadius: 18, padding: 15, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 26 },
  privacyCopy: { flex: 1 },
  privacyTitle: { fontSize: 14, fontWeight: '800', marginBottom: 3 },
  settingsGroup: { marginBottom: 20 },
  settingsRow: { minHeight: 69, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  settingsIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  settingsCopy: { flex: 1 },
  version: { textAlign: 'center', fontSize: 12, marginTop: 4, marginBottom: 16 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, paddingBottom: 30 },
  grabber: { width: 38, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: 25 },
  sheetIcon: { width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  sheetTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 8 },
  sheetBody: { fontSize: 15, lineHeight: 22, marginBottom: 18 },
  permissionNote: { padding: 13, borderRadius: 15, flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginBottom: 18 },
  trackingChoice: { minHeight: 72, borderWidth: 1.5, borderRadius: 16, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 9 },
  trackingRadio: { width: 22, height: 22, borderWidth: 2, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  trackingRadioSelected: { width: 10, height: 10, borderRadius: 5 },
  cancelButton: { alignItems: 'center', justifyContent: 'center', minHeight: 46, marginTop: 4 },
  cancelText: { fontSize: 15, fontWeight: '700' },
  quietAction: { alignItems: 'center', justifyContent: 'center', minHeight: 38 },
  quietActionText: { fontSize: 12, fontWeight: '600' },
  checkInIcon: { width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  fieldLabel: { fontSize: 11, letterSpacing: 1, fontWeight: '800', marginBottom: 8, marginTop: 2 },
  annotationInput: { height: 52, borderWidth: 1, borderRadius: 15, paddingHorizontal: 15, fontSize: 16, marginBottom: 18 },
  annotationCategories: { gap: 8, paddingBottom: 5, marginBottom: 14 },
  annotationChip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, borderWidth: 1 },
  runwayCard: { padding: 18, marginBottom: 23 },
  runwayHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  runwayAmount: { fontSize: 38, fontWeight: '800', letterSpacing: -1, marginTop: 4, marginBottom: 5 },
  runwayMark: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  runwayMeta: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  dashboardSectionHead: { marginBottom: 2 },
  budgetRhythmRow: { flexDirection: 'row', gap: 9, marginBottom: 14 },
  rhythmCard: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 17, padding: 11 },
  rhythmTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rhythmLabel: { fontSize: 12, fontWeight: '600' },
  rhythmDot: { width: 7, height: 7, borderRadius: 4 },
  rhythmPercent: { fontSize: 23, fontWeight: '800', marginTop: 9 },
  rhythmTrack: { height: 5, borderRadius: 3, overflow: 'hidden', marginTop: 8 },
  rhythmFill: { height: '100%', borderRadius: 3 },
  rhythmFoot: { fontSize: 11, lineHeight: 15, marginTop: 7 },
  commitmentCard: { borderRadius: 21, padding: 17, marginBottom: 15 },
  commitmentHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  commitmentRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  commitmentIcon: { width: 39, height: 39, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  commitmentCopy: { flex: 1 },
  commitmentName: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', marginBottom: 3 },
  commitmentDetail: { color: '#C4CED2', fontSize: 12, lineHeight: 17 },
  commitmentAmount: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  commitmentDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.12)', marginVertical: 13 },
  quickActionsRow: { flexDirection: 'row', gap: 10, marginBottom: 20 },
  quickAction: { flex: 1, height: 48, borderRadius: 15, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  quickActionPrimary: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  quickActionSecondary: { fontSize: 14, fontWeight: '700' },
  uncategorizedBanner: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 13, backgroundColor: 'transparent', borderWidth: 1, borderColor: '#D9C58F', borderRadius: 17, marginBottom: 24 },
  uncategorizedIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  activitySummary: { borderWidth: 1, borderRadius: 17, padding: 15, flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  activityTotal: { fontSize: 23, fontWeight: '800', marginTop: 4 },
  activityCount: { fontSize: 23, fontWeight: '800', marginTop: 4 },
  activitySummaryDivider: { width: 1, height: 36, marginHorizontal: 26 },
  filterMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: -11, marginBottom: 9 },
  sortButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8 },
  filterAction: { fontSize: 13, fontWeight: '700' },
  planSegments: { gap: 8, paddingBottom: 18 },
  planSummary: { padding: 19, borderRadius: 21, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 },
  periodSelector: { flexDirection: 'row', alignSelf: 'flex-start', gap: 8, marginBottom: 18 },
  planTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  historyRow: { minHeight: 67, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 11 },
  historyMark: { width: 33, height: 33, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  summaryIcon: { width: 53, height: 53, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  loanCard: { padding: 15, marginBottom: 11 },
  loanTop: { flexDirection: 'row', alignItems: 'center' },
  loanDue: { fontSize: 12, fontWeight: '700' },
  loanDivider: { height: 1, marginVertical: 14 },
  loanStats: { flexDirection: 'row', justifyContent: 'space-between' },
  loanValue: { fontSize: 15, fontWeight: '700', marginTop: 5 },
  reminderNote: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 15, padding: 13, marginTop: 4, marginBottom: 10 },
  incomeHero: { borderRadius: 21, padding: 18, marginBottom: 24 },
  incomeStatus: { borderRadius: 14, paddingHorizontal: 9, paddingVertical: 5 },
  incomeProgressTrack: { height: 7, borderRadius: 4, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.15)', marginTop: 17, marginBottom: 10 },
  incomeProgressFill: { height: '100%', width: '59%', borderRadius: 4 },
  incomeSourceRow: { minHeight: 74, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center' },
  incomeSourceAmount: { fontSize: 14, fontWeight: '700' },
  profileCard: { padding: 15, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 23 },
  profileAvatar: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  moreList: { overflow: 'hidden' },
  moreRow: { minHeight: 72, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 11 },
  moreIcon: { width: 39, height: 39, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  localNote: { marginTop: 20, borderRadius: 15, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 10 },
  pageHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 24 },
  pageHeaderCopy: { flex: 1 },
  pageTitle: { fontSize: 25, fontWeight: '800', letterSpacing: -0.5 },
  alertSettings: { overflow: 'hidden', marginBottom: 26 },
  alertCard: { padding: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 9 },
  alertAmount: { fontSize: 12, fontWeight: '700', marginTop: 6 },
  ruleIntro: { padding: 13, borderRadius: 15, flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 23 },
  ruleCard: { minHeight: 65, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  ruleTag: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  setupHero: { borderRadius: 22, padding: 20, marginBottom: 24 },
  setupOrb: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  setupTitle: { color: '#FFFFFF', fontSize: 23, lineHeight: 28, fontWeight: '800', maxWidth: 260 },
  setupBody: { color: '#C4CED2', fontSize: 14, lineHeight: 20, marginTop: 8 },
  setupTrack: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 19 },
  setupFill: { height: '100%', borderRadius: 3 },
  setupFoot: { color: '#D8E0E2', fontSize: 12, fontWeight: '600', marginTop: 8 },
  setupRow: { minHeight: 73, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 11 },
  setupStepIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  prototypeNote: { padding: 11, borderRadius: 13, flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  amountInput: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  amountCurrency: { fontSize: 24, fontWeight: '700' },
  amountField: { flex: 1, fontSize: 25, fontWeight: '700', padding: 0 },
  detailSheet: { maxHeight: '92%', borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  detailSheetContent: { padding: 22, paddingBottom: 30 },
  detailAmountRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 },
  detailInfo: { flexDirection: 'row', justifyContent: 'space-between', padding: 13, marginBottom: 18 },
  detailInfoCell: { flex: 1 },
  detailInfoValue: { fontSize: 13, fontWeight: '700', marginTop: 6 },
  receiptPlaceholder: { minHeight: 55, borderWidth: 1, borderStyle: 'dashed', borderRadius: 15, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 15 },
});
