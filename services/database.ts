// SQLite Database Service for Mobile App
import SQLite from 'react-native-sqlite-storage';
import {
    Bill,
    Payment,
    Reading
} from '../types/consumer';

SQLite.DEBUG(true);
SQLite.enablePromise(true);

class DatabaseService {
  private db: SQLite.SQLiteDatabase | null = null;

  async initDatabase(): Promise<void> {
    try {
      this.db = await SQLite.openDatabase({
        name: 'water_billing_local.db',
        location: 'default',
      });

      await this.createTables();
      console.log('SQLite database initialized successfully');
    } catch (error) {
      console.error('Database initialization error:', error);
      throw error;
    }
  }

  private async createTables(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    const tables = [
      // Accounts table (local copy)
      `CREATE TABLE IF NOT EXISTS accounts (
        AccountID INTEGER PRIMARY KEY,
        Username TEXT UNIQUE NOT NULL,
        Role_ID INTEGER,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Consumer table (local copy)
      `CREATE TABLE IF NOT EXISTS consumers (
        Consumer_ID INTEGER PRIMARY KEY,
        First_Name TEXT,
        Last_Name TEXT,
        Address TEXT,
        Zone_ID INTEGER,
        Classification_ID INTEGER,
        Login_ID INTEGER,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Meter table (local copy)
      `CREATE TABLE IF NOT EXISTS meters (
        Meter_ID INTEGER PRIMARY KEY,
        Consumer_ID INTEGER,
        Meter_Serial_Number TEXT,
        Meter_Size TEXT,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Readings table (with sync support)
      `CREATE TABLE IF NOT EXISTS readings (
        Reading_ID INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id INTEGER,
        Route_ID INTEGER,
        Consumer_ID INTEGER,
        Meter_ID INTEGER,
        Meter_Reader_ID INTEGER,
        Created_Date TEXT,
        Reading_Status TEXT CHECK(Reading_Status IN ('Normal','Locked','Malfunction','Estimated')),
        Previous_Reading REAL,
        Current_Reading REAL,
        sync_status TEXT DEFAULT 'pending',
        last_modified INTEGER DEFAULT 0,
        created_locally INTEGER DEFAULT 1
      )`,

      // Bills table (local copy)
      `CREATE TABLE IF NOT EXISTS bills (
        Bill_ID INTEGER PRIMARY KEY,
        Consumer_ID INTEGER,
        Reading_ID INTEGER,
        Billing_Officer_ID INTEGER,
        Billing_Month TEXT,
        Amount_Due REAL,
        Penalty REAL,
        Previous_Balance REAL,
        Previous_Penalty REAL,
        Connection_Fee REAL,
        Total_Amount REAL,
        Due_Date TEXT,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Payments table (local copy)
      `CREATE TABLE IF NOT EXISTS payments (
        PaymentID INTEGER PRIMARY KEY,
        ConsumerID INTEGER,
        BillID INTEGER,
        PaymentDate TEXT,
        AmountPaid REAL,
        ORNumber TEXT,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Zones table (reference data)
      `CREATE TABLE IF NOT EXISTS zones (
        Zone_ID INTEGER PRIMARY KEY,
        Zone_Name TEXT NOT NULL,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Classifications table (reference data)
      `CREATE TABLE IF NOT EXISTS classifications (
        Classification_ID INTEGER PRIMARY KEY,
        Classification_Name TEXT NOT NULL,
        sync_status TEXT DEFAULT 'synced',
        last_modified INTEGER DEFAULT 0
      )`,

      // Sync log table
      `CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        record_id INTEGER NOT NULL,
        action TEXT CHECK(action IN ('insert','update','delete')),
        timestamp INTEGER DEFAULT (strftime('%s','now')),
        synced INTEGER DEFAULT 0
      )`
    ];

    for (const tableSQL of tables) {
      await this.db.executeSql(tableSQL);
    }
  }

  // Consumer operations
  async getConsumerProfile(loginId: number): Promise<any> {
    if (!this.db) throw new Error('Database not initialized');

    const [results] = await this.db.executeSql(`
      SELECT 
        c.*,
        a.Username,
        a.Role_ID,
        m.Meter_Serial_Number,
        m.Meter_Size,
        z.Zone_Name,
        cl.Classification_Name
      FROM consumers c
      LEFT JOIN accounts a ON c.Login_ID = a.AccountID
      LEFT JOIN meters m ON c.Consumer_ID = m.Consumer_ID
      LEFT JOIN zones z ON c.Zone_ID = z.Zone_ID
      LEFT JOIN classifications cl ON c.Classification_ID = cl.Classification_ID
      WHERE c.Login_ID = ?
    `, [loginId]);

    return results.rows.length > 0 ? results.rows.item(0) : null;
  }

  // Bills operations
  async getConsumerBills(consumerId: number, limit: number = 12): Promise<Bill[]> {
    if (!this.db) throw new Error('Database not initialized');

    const [results] = await this.db.executeSql(`
      SELECT * FROM bills 
      WHERE Consumer_ID = ? 
      ORDER BY Due_Date DESC 
      LIMIT ?
    `, [consumerId, limit]);

    const bills: Bill[] = [];
    for (let i = 0; i < results.rows.length; i++) {
      bills.push(results.rows.item(i));
    }
    return bills;
  }

  // Readings operations (for meter readers)
  async insertReading(reading: Omit<Reading, 'Reading_ID'>): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    const timestamp = Date.now();
    
    const [result] = await this.db.executeSql(`
      INSERT INTO readings (
        Route_ID, Consumer_ID, Meter_ID, Meter_Reader_ID,
        Created_Date, Reading_Status, Previous_Reading, Current_Reading,
        sync_status, last_modified, created_locally
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 1)
    `, [
      reading.Route_ID,
      reading.Consumer_ID,
      reading.Meter_ID,
      reading.Meter_Reader_ID,
      reading.Created_Date,
      reading.Reading_Status,
      reading.Previous_Reading,
      reading.Current_Reading,
      timestamp
    ]);

    // Log for sync
    await this.logSync('readings', result.insertId, 'insert');
    
    return result.insertId;
  }

  // Payments operations
  async getConsumerPayments(consumerId: number): Promise<Payment[]> {
    if (!this.db) throw new Error('Database not initialized');

    const [results] = await this.db.executeSql(`
      SELECT * FROM payments 
      WHERE ConsumerID = ? 
      ORDER BY PaymentDate DESC
    `, [consumerId]);

    const payments: Payment[] = [];
    for (let i = 0; i < results.rows.length; i++) {
      payments.push(results.rows.item(i));
    }
    return payments;
  }

  // Sync operations
  async getPendingSyncData(): Promise<any> {
    if (!this.db) throw new Error('Database not initialized');

    const [results] = await this.db.executeSql(`
      SELECT * FROM sync_log WHERE synced = 0 ORDER BY timestamp ASC
    `);

    const syncItems = [];
    for (let i = 0; i < results.rows.length; i++) {
      syncItems.push(results.rows.item(i));
    }
    return syncItems;
  }

  async markSynced(syncLogId: number, serverId?: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.executeSql(`
      UPDATE sync_log SET synced = 1 WHERE id = ?
    `, [syncLogId]);

    // Update server_id if provided (for new records)
    if (serverId) {
      const [syncItem] = await this.db.executeSql(`
        SELECT * FROM sync_log WHERE id = ?
      `, [syncLogId]);
      
      if (syncItem.rows.length > 0) {
        const item = syncItem.rows.item(0);
        await this.db.executeSql(`
          UPDATE ${item.table_name} SET server_id = ?, sync_status = 'synced' 
          WHERE ${item.table_name === 'readings' ? 'Reading_ID' : 'id'} = ?
        `, [serverId, item.record_id]);
      }
    }
  }

  private async logSync(tableName: string, recordId: number, action: string): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.executeSql(`
      INSERT INTO sync_log (table_name, record_id, action) 
      VALUES (?, ?, ?)
    `, [tableName, recordId, action]);
  }

  // Utility methods
  async clearAllData(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    const tables = ['readings', 'bills', 'payments', 'consumers', 'accounts', 'meters', 'zones', 'classifications', 'sync_log'];
    
    for (const table of tables) {
      await this.db.executeSql(`DELETE FROM ${table}`);
    }
  }

  async closeDatabase(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }
}

// Create singleton instance
export const databaseService = new DatabaseService();
export default databaseService;
