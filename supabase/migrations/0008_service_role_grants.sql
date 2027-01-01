-- The API Worker writes workspace + share data with the service role.
-- Make sure it actually has table privileges (RLS bypass is not enough).
grant all on public.profiles, public.folders, public.conversations,
  public.messages, public.canvas_documents, public.memories,
  public.shared_chats, public.attachments
  to service_role;
