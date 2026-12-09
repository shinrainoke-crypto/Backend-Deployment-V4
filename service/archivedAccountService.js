import db from "../database/database.js";

export const archiveAccountForDeletion = async (userId) => {
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const [users] = await connection.execute(
      "SELECT * FROM user WHERE user_id = ? FOR UPDATE",
      [userId]
    );

    if (users.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return { result: "not-found" };
    }

    const user = users[0];
    if (!["inactive", "banned"].includes(String(user.status || "").toLowerCase())) {
      await connection.rollback();
      transactionStarted = false;
      return { result: "ineligible" };
    }

    const displayName = [user.firstname, user.lastname].filter(Boolean).join(" ") || "Unnamed User";
    const [archived] = await connection.execute(
      `INSERT INTO archived_account
        (user_id, display_name, email, status, account_data, archived_at)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [user.user_id, displayName, user.email || null, user.status, JSON.stringify(user)]
    );

    const [deleted] = await connection.execute(
      "DELETE FROM user WHERE user_id = ? AND LOWER(status) IN ('inactive', 'banned')",
      [userId]
    );

    if (deleted.affectedRows !== 1) {
      throw new Error("Account was not deleted after it was archived");
    }

    await connection.commit();
    transactionStarted = false;
    return { result: "archived", archiveId: archived.insertId };
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback();
    }
    throw error;
  } finally {
    connection.release();
  }
};

export const restoreArchivedAccount = async (archiveId) => {
  const connection = await db.getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const [archivedAccounts] = await connection.execute(
      `SELECT account_data FROM archived_account
       WHERE archive_id = ? AND archived_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
       FOR UPDATE`,
      [archiveId]
    );

    if (archivedAccounts.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return false;
    }

    const accountData = typeof archivedAccounts[0].account_data === "string"
      ? JSON.parse(archivedAccounts[0].account_data)
      : archivedAccounts[0].account_data;
    const [columns] = await connection.query("SHOW COLUMNS FROM `user`");
    const userColumnTypes = new Map(columns.map((column) => [column.Field, column.Type]));
    const entries = Object.entries(accountData)
      .filter(([column]) => userColumnTypes.has(column))
      .map(([column, value]) => {
        const type = userColumnTypes.get(column);
        if (
          typeof value === "string" &&
          /^(datetime|timestamp)/i.test(type) &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)
        ) {
          value = value.replace("T", " ").replace(/Z$/, "");
        }
        return [column, value];
      });

    if (!entries.some(([column]) => column === "user_id")) {
      throw new Error("Archived account data is missing its user ID");
    }

    const columnNames = entries.map(([column]) => `\`${column.replace(/`/g, "``")}\``);
    const placeholders = entries.map(() => "?").join(", ");
    await connection.execute(
      `INSERT INTO \`user\` (${columnNames.join(", ")}) VALUES (${placeholders})`,
      entries.map(([, value]) => value)
    );

    const [deleted] = await connection.execute(
      "DELETE FROM archived_account WHERE archive_id = ?",
      [archiveId]
    );
    if (deleted.affectedRows !== 1) {
      throw new Error("Archived account was not removed after it was restored");
    }

    await connection.commit();
    transactionStarted = false;
    return true;
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback();
    }
    throw error;
  } finally {
    connection.release();
  }
};

export const purgeExpiredArchivedAccounts = async () => {
  const [result] = await db.execute(
    "DELETE FROM archived_account WHERE archived_at <= DATE_SUB(NOW(), INTERVAL 7 DAY)"
  );
  return result.affectedRows;
};
