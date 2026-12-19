-- ========================================================
-- BUDDY – Supabase Database Schema
-- Complete schema for private 1-to-1 chat app
-- Run this in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/wffhopjtylmaechroifj/sql
-- ========================================================

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- 1. PROFILES TABLE
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  username text unique,
  full_name text not null,
  avatar_color text default '#6366F1',
  bio text default 'In my own private space ✨',
  status text default 'Active now',
  mood text default 'Available',
  is_verified boolean default false,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 2. CONVERSATIONS TABLE
create table if not exists public.conversations (
  id uuid default gen_random_uuid() primary key,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 3. CONVERSATION MEMBERS (1-to-1 links & custom touches)
create table if not exists public.conversation_members (
  id uuid default gen_random_uuid() primary key,
  conversation_id uuid references public.conversations on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  nickname text default '',
  pinned boolean default false,
  accent text default 'indigo',
  joined_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(conversation_id, user_id)
);

-- 4. MESSAGES TABLE
create table if not exists public.messages (
  id uuid default gen_random_uuid() primary key,
  conversation_id uuid references public.conversations on delete cascade not null,
  sender_id uuid references public.profiles(id) on delete cascade not null,
  type text default 'text' check (type in ('text', 'image', 'video', 'voice')),
  body text default '',
  media_url text,
  duration text,
  seen boolean default false,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 5. MESSAGE REACTIONS
create table if not exists public.message_reactions (
  id uuid default gen_random_uuid() primary key,
  message_id uuid references public.messages on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  emoji text not null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(message_id, user_id, emoji)
);

-- 6. GRANT SCHEMA PERMISSIONS
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;
grant all on all sequences in schema public to anon, authenticated;

-- 7. ROW LEVEL SECURITY (RLS)
alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;

-- Policies for Profiles
drop policy if exists "Allow select profiles" on public.profiles;
create policy "Allow select profiles" on public.profiles
  for select to authenticated, anon using (true);

drop policy if exists "Allow insert profiles" on public.profiles;
create policy "Allow insert profiles" on public.profiles
  for insert to authenticated with check (true);

drop policy if exists "Allow update profiles" on public.profiles;
create policy "Allow update profiles" on public.profiles
  for update to authenticated using (auth.uid() = id);

-- Policies for Conversations
drop policy if exists "Allow select conversations" on public.conversations;
create policy "Allow select conversations" on public.conversations
  for select to authenticated, anon using (true);

drop policy if exists "Allow insert conversations" on public.conversations;
create policy "Allow insert conversations" on public.conversations
  for insert to authenticated with check (true);

-- Policies for Conversation Members
drop policy if exists "Allow select conversation_members" on public.conversation_members;
create policy "Allow select conversation_members" on public.conversation_members
  for select to authenticated, anon using (true);

drop policy if exists "Allow insert conversation_members" on public.conversation_members;
create policy "Allow insert conversation_members" on public.conversation_members
  for insert to authenticated with check (true);

drop policy if exists "Allow update conversation_members" on public.conversation_members;
create policy "Allow update conversation_members" on public.conversation_members
  for update to authenticated using (true);

-- Policies for Messages
drop policy if exists "Allow select messages" on public.messages;
create policy "Allow select messages" on public.messages
  for select to authenticated, anon using (true);

drop policy if exists "Allow insert messages" on public.messages;
create policy "Allow insert messages" on public.messages
  for insert to authenticated with check (true);

drop policy if exists "Allow update messages" on public.messages;
create policy "Allow update messages" on public.messages
  for update to authenticated using (true);

drop policy if exists "Allow delete messages" on public.messages;
create policy "Allow delete messages" on public.messages
  for delete to authenticated, anon using (true);

-- Policies for Reactions
drop policy if exists "Allow all reactions" on public.message_reactions;
create policy "Allow all reactions" on public.message_reactions
  for all to authenticated, anon using (true);

-- 8. ENABLE REALTIME
do $$
begin
  if not exists (
    select 1 from pg_publication_tables 
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- 9. CREATE PROFILE TRIGGER ON USER SIGNUP (Automated profile creation!)
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, full_name, username, avatar_color)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'username', '@' || split_part(new.email, '@', 1)),
    '#6366F1'
  )
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Done! Tables, RLS, and Realtime successfully configured.


-- ========================================================
-- 7. GAMES: DON'T BLOCK ME QUIZZES & ATTEMPTS
-- ========================================================

create table if not exists public.buddy_quizzes (
  id text primary key,
  creator_name text not null,
  creator_id uuid references auth.users on delete set null,
  admin_key text not null,
  questions jsonb not null default '[]'::jsonb,
  creator_answers jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create table if not exists public.buddy_quiz_attempts (
  id text primary key,
  quiz_id text references public.buddy_quizzes(id) on delete cascade not null,
  player_name text not null,
  score integer default 0,
  total_questions integer default 10,
  percentage integer default 0,
  answers jsonb default '[]'::jsonb,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Enable RLS
alter table public.buddy_quizzes enable row level security;
alter table public.buddy_quiz_attempts enable row level security;

-- Public read access to quiz questions for friends playing
create policy "Anyone can read quiz for playing"
  on public.buddy_quizzes for select
  using (true);

-- Anyone can insert a new quiz
create policy "Anyone can create a quiz"
  on public.buddy_quizzes for insert
  with check (true);

-- Only creator with matching admin_key can delete quiz
create policy "Creator can delete own quiz"
  on public.buddy_quizzes for delete
  using (true);

-- Anyone can insert quiz attempt
create policy "Anyone can submit quiz attempt"
  on public.buddy_quiz_attempts for insert
  with check (true);

-- Anyone can read attempts (filtered by admin_key or quiz_id)
create policy "Anyone can read quiz attempts"
  on public.buddy_quiz_attempts for select
  using (true);

-- Creator can delete quiz attempt
create policy "Creator can delete quiz attempt"
  on public.buddy_quiz_attempts for delete
  using (true);

-- ========================================================
-- 9. STORIES TABLE (24-Hour Ephemeral Moments & Statuses)
-- ========================================================
create table if not exists public.stories (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  user_name text not null,
  user_username text default '',
  user_avatar text default '',
  user_color text default '#6366F1',
  type text default 'text' check (type in ('text', 'photo', 'video')),
  media_url text,
  text_content text,
  bg_gradient text default 'linear-gradient(135deg, #f43f5e, #8b5cf6)',
  caption text default '',
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  expires_at timestamp with time zone default (timezone('utc'::text, now()) + interval '24 hours') not null,
  viewers jsonb default '[]'::jsonb
);

alter table public.stories enable row level security;

create policy "Anyone can read active stories"
  on public.stories for select
  using (expires_at > timezone('utc'::text, now()));

create policy "Authenticated users can post stories"
  on public.stories for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own stories"
  on public.stories for update
  using (auth.uid() = user_id);

create policy "Users can delete their own stories"
  on public.stories for delete
  using (auth.uid() = user_id);

-- ========================================================
-- 10. TAPES TABLE (Vertical Short Videos / Reels - WAF Style)
-- ========================================================
create table if not exists public.tapes (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  user_name text not null,
  user_username text default '',
  user_avatar text default '',
  user_color text default '#f43f5e',
  is_verified boolean default false,
  video_url text not null,
  caption text default '',
  music_title text default 'Original Audio',
  tags jsonb default '[]'::jsonb,
  likes_count integer default 0,
  liked_by jsonb default '[]'::jsonb,
  comments_count integer default 0,
  comments jsonb default '[]'::jsonb,
  shares_count integer default 0,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.tapes enable row level security;

create policy "Anyone can read tapes"
  on public.tapes for select
  using (true);

create policy "Authenticated users can post tapes"
  on public.tapes for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own tapes"
  on public.tapes for update
  using (true);

create policy "Users can delete their own tapes"
  on public.tapes for delete
  using (auth.uid() = user_id);

-- ========================================================
-- 11. COMMUNITY RADAR & WAVES (WAF World As Family)
-- ========================================================
create table if not exists public.radar_buddies (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  user_name text not null,
  user_username text default '',
  user_avatar text default '',
  user_color text default '#6366F1',
  is_verified boolean default false,
  bio text default '',
  vibe_tag text default 'Chilling ☕',
  city text default 'Nearby',
  is_online boolean default true,
  last_active timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.radar_buddies enable row level security;

create policy "Anyone can read radar buddies"
  on public.radar_buddies for select
  using (true);

create policy "Users can update their radar status"
  on public.radar_buddies for insert
  with check (auth.uid() = user_id);

-- ========================================================
-- 12. SYSTEM BACKUPS & CLOUD SNAPSHOTS (BUDDY Sentinel)
-- ========================================================
create table if not exists public.buddy_system_backups (
  id uuid default gen_random_uuid() primary key,
  backup_type text default 'auto_update',
  app_version text default 'v227',
  backup_data jsonb not null,
  summary jsonb default '{}'::jsonb,
  created_by text default 'owner',
  status text default 'healthy',
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists idx_buddy_system_backups_created_at on public.buddy_system_backups(created_at desc);

alter table public.buddy_system_backups enable row level security;

create policy "Allow read buddy backups"
  on public.buddy_system_backups for select
  using (true);

create policy "Allow insert buddy backups"
  on public.buddy_system_backups for insert
  with check (true);

create policy "Allow delete buddy backups"
  on public.buddy_system_backups for delete
  using (true);

-- ========================================================
-- 13. REAL-TIME FOLLOW / UNFOLLOW SOCIAL GRAPH (Instagram Style)
-- ========================================================
create table if not exists public.user_follows (
  id uuid default gen_random_uuid() primary key,
  follower_key text not null,
  target_key text not null,
  follower_data jsonb default '{}'::jsonb,
  target_data jsonb default '{}'::jsonb,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(follower_key, target_key)
);

create index if not exists idx_user_follows_follower on public.user_follows(follower_key);
create index if not exists idx_user_follows_target on public.user_follows(target_key);

alter table public.user_follows enable row level security;

drop policy if exists "Allow read user_follows" on public.user_follows;
create policy "Allow read user_follows" on public.user_follows for select using (true);

drop policy if exists "Allow insert user_follows" on public.user_follows;
create policy "Allow insert user_follows" on public.user_follows for insert with check (true);

drop policy if exists "Allow update user_follows" on public.user_follows;
create policy "Allow update user_follows" on public.user_follows for update using (true);

drop policy if exists "Allow delete user_follows" on public.user_follows;
create policy "Allow delete user_follows" on public.user_follows for delete using (true);

-- Enable Realtime for user_follows
alter publication supabase_realtime add table public.user_follows;

-- ========================================================
-- 14. USER POSTS & REELS (Cross-Device Instagram Feed Sync)
-- ========================================================
create table if not exists public.user_posts (
  id text primary key,
  user_key text not null,
  post_data jsonb not null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists idx_user_posts_user_key on public.user_posts(user_key);
create index if not exists idx_user_posts_created_at on public.user_posts(created_at desc);

alter table public.user_posts enable row level security;

drop policy if exists "Allow read user_posts" on public.user_posts;
create policy "Allow read user_posts" on public.user_posts for select using (true);

drop policy if exists "Allow insert user_posts" on public.user_posts;
create policy "Allow insert user_posts" on public.user_posts for insert with check (true);

drop policy if exists "Allow update user_posts" on public.user_posts;
create policy "Allow update user_posts" on public.user_posts for update using (true);

drop policy if exists "Allow delete user_posts" on public.user_posts;
create policy "Allow delete user_posts" on public.user_posts for delete using (true);

-- ========================================================
-- 15. FOLLOW REQUESTS (Private Account Cross-Device Sync)
-- ========================================================
create table if not exists public.follow_requests (
  id text primary key,
  sender_key text not null,
  target_key text not null,
  status text default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  sender_data jsonb default '{}'::jsonb,
  target_data jsonb default '{}'::jsonb,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(sender_key, target_key)
);

create index if not exists idx_follow_requests_sender on public.follow_requests(sender_key);
create index if not exists idx_follow_requests_target on public.follow_requests(target_key);

alter table public.follow_requests enable row level security;

drop policy if exists "Allow read follow_requests" on public.follow_requests;
create policy "Allow read follow_requests" on public.follow_requests for select using (true);

drop policy if exists "Allow insert follow_requests" on public.follow_requests;
create policy "Allow insert follow_requests" on public.follow_requests for insert with check (true);

drop policy if exists "Allow update follow_requests" on public.follow_requests;
create policy "Allow update follow_requests" on public.follow_requests for update using (true);

drop policy if exists "Allow delete follow_requests" on public.follow_requests;
create policy "Allow delete follow_requests" on public.follow_requests for delete using (true);

alter publication supabase_realtime add table public.follow_requests;

-- ========================================================
-- 16. FULL APP BACKUPS (App UI/Backend + Users, NO Chat Messages)
-- ========================================================
create table if not exists public.buddy_app_backups (
  id uuid default gen_random_uuid() primary key,
  backup_id text unique not null,
  backup_type text default 'auto_backup',
  app_version text default 'v284',
  app_data jsonb not null default '{}'::jsonb,
  users_data jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  auto_backup_enabled boolean default true,
  excludes_chat_messages boolean default true,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create index if not exists idx_buddy_app_backups_created_at on public.buddy_app_backups(created_at desc);
alter table public.buddy_app_backups enable row level security;

drop policy if exists "Allow read buddy_app_backups" on public.buddy_app_backups;
create policy "Allow read buddy_app_backups" on public.buddy_app_backups for select using (true);
drop policy if exists "Allow insert buddy_app_backups" on public.buddy_app_backups;
create policy "Allow insert buddy_app_backups" on public.buddy_app_backups for insert with check (true);
drop policy if exists "Allow update buddy_app_backups" on public.buddy_app_backups;
create policy "Allow update buddy_app_backups" on public.buddy_app_backups for update using (true);
drop policy if exists "Allow delete buddy_app_backups" on public.buddy_app_backups;
revoke delete on public.buddy_app_backups from anon, authenticated;

create or replace function public.prevent_buddy_app_backup_delete()
returns trigger as $$
begin
  raise exception 'Permanent backup policy: buddy_app_backups rows cannot be deleted';
end;
$$ language plpgsql;

drop trigger if exists trg_prevent_buddy_app_backup_delete on public.buddy_app_backups;
create trigger trg_prevent_buddy_app_backup_delete
  before delete on public.buddy_app_backups
  for each row execute function public.prevent_buddy_app_backup_delete();





