export function Hidden({ id, intent }: { id: string; intent: string }) {
  return (
    <>
      <input type="hidden" name="ticketId" value={id} />
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}
