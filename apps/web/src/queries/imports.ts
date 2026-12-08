import type { CsvDefinition } from "@gousset/import";
import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";

import {
  getImportProfilesFor,
  listImportProfiles,
  listLibraryProfiles,
  readLibraryNotices,
} from "@/functions/import-profiles";
import {
  getCsvPreview,
  getCsvQuestions,
  getImport,
  getImportAccounts,
  getImportHistory,
  listImportMonth,
} from "@/functions/imports";

/**
 * The imports domain's query keys (docs/architecture.md, "Data loading and skeletons"): the list,
 * each import, the accounts a file may go to, a waiting CSV's questions and its preview with a
 * profile, the import profiles, the library's (#258), and what is said of the user's copies.
 */
export const importKeys = {
  all: ["import"] as const,
  list: () => [...importKeys.all, "list"] as const,
  history: () => [...importKeys.list(), "history"] as const,
  month: (month: string) => [...importKeys.list(), "month", month] as const,
  one: (id: string) => [...importKeys.all, "one", id] as const,
  accounts: () => [...importKeys.all, "accounts"] as const,
  csv: (id: string) => [...importKeys.all, "csv", id] as const,
  preview: (id: string, profile: CsvDefinition) =>
    [...importKeys.all, "preview", id, profile] as const,
  profiles: () => [...importKeys.all, "profiles"] as const,
  profilesFor: (id: string) => [...importKeys.profiles(), id] as const,
  library: () => [...importKeys.profiles(), "library"] as const,
  // Apart from `all`, which the screen reads again as imports end: a notice said once stays shown.
  notices: () => ["import-notices"] as const,
};

export const importQueries = {
  /** What the screen shows first (#510): the files waiting, the months, the accounts' reach. */
  history: () =>
    queryOptions({
      queryKey: importKeys.history(),
      queryFn: () => getImportHistory(),
    }),
  /** A month's imported files, newest first, a page at a time. */
  month: (month: string) =>
    infiniteQueryOptions({
      queryKey: importKeys.month(month),
      // The first page is read from the newest: "" names none.
      queryFn: ({ pageParam }) =>
        listImportMonth({ data: { month, before: pageParam === "" ? null : pageParam } }),
      initialPageParam: "",
      getNextPageParam: (page) => page.next ?? undefined,
    }),
  one: (id: string) =>
    queryOptions({
      queryKey: importKeys.one(id),
      queryFn: () => getImport({ data: { importId: id } }),
    }),
  accounts: () =>
    queryOptions({
      queryKey: importKeys.accounts(),
      queryFn: () => getImportAccounts(),
    }),
  csv: (id: string) =>
    queryOptions({
      queryKey: importKeys.csv(id),
      queryFn: () => getCsvQuestions({ data: { importId: id } }),
      staleTime: Infinity,
    }),
  /**
   * The file read with the profile being made: the last result stays shown while the next one is
   * read, so that the preview does not blink at each change.
   */
  preview: (id: string, profile: CsvDefinition) =>
    queryOptions({
      queryKey: importKeys.preview(id, profile),
      queryFn: () => getCsvPreview({ data: { importId: id, profile } }),
      staleTime: Infinity,
      placeholderData: keepPreviousData,
    }),
  /** The user's profiles, by name. */
  profiles: () =>
    queryOptions({
      queryKey: importKeys.profiles(),
      queryFn: () => listImportProfiles(),
    }),
  /** The profiles that read the import's file: the user's, then the library's that would. */
  profilesFor: (id: string) =>
    queryOptions({
      queryKey: importKeys.profilesFor(id),
      queryFn: () => getImportProfilesFor({ data: { importId: id } }),
    }),
  /** The library's profiles, none the user's until taken. */
  library: () =>
    queryOptions({
      queryKey: importKeys.library(),
      queryFn: () => listLibraryProfiles(),
      staleTime: Infinity,
    }),
  /**
   * What is said of the user's copies of library profiles: those brought up to date are said once,
   * so the answer is kept for the page's life and never fetched again behind the user's back.
   */
  notices: () =>
    queryOptions({
      queryKey: importKeys.notices(),
      queryFn: () => readLibraryNotices(),
      staleTime: Infinity,
      refetchOnWindowFocus: false,
    }),
};
