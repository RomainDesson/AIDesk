#!/bin/sh
# Claude Code status line
input=$(cat)


# --- Data extraction ---
cwd=$(echo "$input" | jq -r '.workspace.current_dir // .cwd // ""')
model=$(echo "$input" | jq -r '.model.display_name // ""')
used=$(echo "$input" | jq -r '(.context_window.used_percentage // empty)')
# Calculate total used tokens from current_usage
used_tokens=$(echo "$input" | jq -r '[.context_window.current_usage // {} | .input_tokens, .output_tokens, .cache_creation_input_tokens, .cache_read_input_tokens | numbers] | add // empty')

# --- Git branch (skip lock to avoid blocking) ---
branch=""
if git_branch=$(GIT_OPTIONAL_LOCKS=0 git -C "$cwd" symbolic-ref --short HEAD 2>/dev/null); then
  branch="$git_branch"
elif git_branch=$(GIT_OPTIONAL_LOCKS=0 git -C "$cwd" rev-parse --short HEAD 2>/dev/null); then
  branch="$git_branch"
fi

# --- Context bar ---
ctx_segment=""
if [ -n "$used" ]; then
  used_int=$(printf "%.0f" "$used")
  # Pick color: green → yellow → red
  if [ "$used_int" -lt 50 ]; then
    ctx_color="\033[32m"   # green
  elif [ "$used_int" -lt 80 ]; then
    ctx_color="\033[33m"   # yellow
  else
    ctx_color="\033[31m"   # red
  fi
  # Format token count as compact number (e.g. 45k, 1.2M)
  tokens_display=""
  if [ -n "$used_tokens" ]; then
    if [ "$used_tokens" -ge 1000000 ]; then
      tokens_display=$(awk "BEGIN { printf \"%.1fM\", $used_tokens/1000000 }")
    elif [ "$used_tokens" -ge 1000 ]; then
      tokens_display=$(awk "BEGIN { printf \"%.0fk\", $used_tokens/1000 }")
    else
      tokens_display="${used_tokens}"
    fi
    tokens_display=" (${tokens_display})"
  fi

  # Progress bar: 10 chars wide using block characters
  bar_width=10
  filled=$(awk "BEGIN { printf \"%.0f\", $used_int * $bar_width / 100 }")
  empty=$((bar_width - filled))
  bar=""
  i=0; while [ "$i" -lt "$filled" ]; do bar="${bar}█"; i=$((i+1)); done
  i=0; while [ "$i" -lt "$empty" ]; do bar="${bar}░"; i=$((i+1)); done

  ctx_segment=" \033[2m·\033[0m ${ctx_color}${bar} ${used_int}%%${tokens_display}\033[0m"
fi

# --- Directory (basename only) ---
dir_name=$(basename "$cwd")

# --- Compose ---
# Dim separators, normal text
DIM="\033[2m"
RESET="\033[0m"
CYAN="\033[36m"
MAGENTA="\033[35m"
YELLOW="\033[33m"

printf "${DIM}╴${RESET}"

# Directory
printf " ${CYAN}${dir_name}${RESET}"

# Git branch
if [ -n "$branch" ]; then
  printf " ${DIM}on${RESET} ${YELLOW}${branch}${RESET}"
fi

# Separator
printf " ${DIM}·${RESET}"

# Model
if [ -n "$model" ]; then
  printf " ${MAGENTA}${model}${RESET}"
fi

# Context
if [ -n "$ctx_segment" ]; then
  printf "${ctx_segment}"
fi

printf " ${DIM}╴${RESET}\n"
